import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Cron } from '@nestjs/schedule';
import { Queue } from 'bullmq';
import { getDb, policyWebhookDeliveries, policyEvaluations } from '@tinyops/db';
import { eq, and, desc, or, inArray, lt, sql } from 'drizzle-orm';
import { logger } from '../../common/logger';
import { QUEUE_NAMES, CRON_PATTERNS } from '../../common/queue-config';
import { PolicyWebhookService } from './policy-webhook.service';
import { EnforcementService } from './enforcement.service';

export interface PolicyEvaluationJobData {
  orgId: string;
  repo: string;
  prNumber: number;
  sha: string;
  deliveryId: string;
  webhookDeliveryDbId: string;
}

@Injectable()
export class PolicyEvaluationQueueService {
  constructor(
    private readonly webhookService: PolicyWebhookService,
    private readonly enforcementService: EnforcementService,
    @InjectQueue(QUEUE_NAMES.POLICY_EVALUATIONS) private readonly evalQueue: Queue,
    @InjectQueue(QUEUE_NAMES.NOTIFICATION_TRIGGERS) private readonly triggerQueue: Queue,
  ) {}

  async queueEvaluation(params: PolicyEvaluationJobData): Promise<boolean> {
    try {
      const jobId = `eval:${params.orgId}:${params.repo}:${params.prNumber}:${params.sha}`;
      await this.evalQueue.add('evaluate', params, {
        jobId,
        attempts: 3,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: { count: 500 },
        removeOnFail: { count: 1000 },
      });
      return true;
    } catch (error) {
      logger.warn(
        { error: String(error), orgId: params.orgId, repo: params.repo },
        'Failed to queue policy evaluation',
      );
      return false;
    }
  }

  async queueReEvaluation(orgId: string, repo?: string, prNumber?: number): Promise<number> {
    const db = getDb();

    const conditions = [
      eq(policyWebhookDeliveries.orgId, orgId),
      eq(policyWebhookDeliveries.evalStatus, 'evaluation_failed'),
    ];
    if (repo) conditions.push(eq(policyWebhookDeliveries.repo, repo));
    if (prNumber != null) conditions.push(eq(policyWebhookDeliveries.prNumber, prNumber));

    const failedDeliveries = await db
      .select({
        id: policyWebhookDeliveries.id,
        repo: policyWebhookDeliveries.repo,
        prNumber: policyWebhookDeliveries.prNumber,
        deliveryId: policyWebhookDeliveries.deliveryId,
      })
      .from(policyWebhookDeliveries)
      .where(and(...conditions))
      .limit(50);

    const validDeliveries = failedDeliveries.filter((d) => d.repo && d.prNumber);
    if (validDeliveries.length === 0) return 0;

    const repoPrPairs = [...new Set(validDeliveries.map((d) => `${d.repo}:${d.prNumber}`))];
    const latestShas = await this.bulkGetLatestShas(orgId, repoPrPairs);

    let queued = 0;
    /* eslint-disable tinyops/no-await-in-loop -- BullMQ queue.add is local, <5ms, needs sequential dedup via jobId */
    for (const d of validDeliveries) {
      const sha = latestShas.get(`${d.repo}:${d.prNumber}`);
      if (!sha) continue;

      const success = await this.queueEvaluation({
        orgId,
        repo: d.repo!,
        prNumber: d.prNumber!,
        sha,
        deliveryId: d.deliveryId ?? '',
        webhookDeliveryDbId: d.id,
      });
      if (success) queued++;
    }
    /* eslint-enable tinyops/no-await-in-loop */

    return queued;
  }

  private async bulkGetLatestShas(
    orgId: string,
    repoPrPairs: string[],
  ): Promise<Map<string, string>> {
    if (repoPrPairs.length === 0) return new Map();

    const db = getDb();
    const pairs = repoPrPairs.map((p) => {
      const [repo, prStr] = p.split(':');
      return { repo, prNumber: Number(prStr) };
    });

    const orConditions = pairs.map((p) =>
      and(
        eq(policyEvaluations.repo, p.repo),
        eq(policyEvaluations.prNumber, p.prNumber),
      ),
    );

    const rows = await db
      .select({
        repo: policyEvaluations.repo,
        prNumber: policyEvaluations.prNumber,
        sha: policyEvaluations.sha,
      })
      .from(
        db
          .select({
            repo: policyEvaluations.repo,
            prNumber: policyEvaluations.prNumber,
            sha: policyEvaluations.sha,
            rn: sql<number>`ROW_NUMBER() OVER (PARTITION BY ${policyEvaluations.repo}, ${policyEvaluations.prNumber} ORDER BY ${policyEvaluations.evaluatedAt} DESC)`.as('rn'),
          })
          .from(policyEvaluations)
          .where(and(eq(policyEvaluations.orgId, orgId), or(...orConditions)))
          .as('ranked'),
      )
      .where(eq(sql`rn`, 1))
      .limit(repoPrPairs.length);

    const result = new Map<string, string>();
    for (const row of rows) {
      if (row.repo && row.sha) {
        result.set(`${row.repo}:${row.prNumber}`, row.sha);
      }
    }

    return result;
  }

  async getStaleChecks(orgId: string) {
    const db = getDb();
    const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000);
    return db
      .select({
        id: policyWebhookDeliveries.id,
        repo: policyWebhookDeliveries.repo,
        prNumber: policyWebhookDeliveries.prNumber,
        pendingSince: policyWebhookDeliveries.receivedAt,
      })
      .from(policyWebhookDeliveries)
      .where(
        and(
          eq(policyWebhookDeliveries.orgId, orgId),
          inArray(policyWebhookDeliveries.evalStatus, ['evaluating', 'retrying']),
          lt(policyWebhookDeliveries.receivedAt, twoMinutesAgo),
        ),
      )
      .limit(20);
  }

  async retryEvaluation(deliveryId: string, orgId: string): Promise<{ queued: boolean }> {
    const db = getDb();
    const [delivery] = await db
      .select()
      .from(policyWebhookDeliveries)
      .where(and(eq(policyWebhookDeliveries.id, deliveryId), eq(policyWebhookDeliveries.orgId, orgId)))
      .limit(1);

    if (!delivery || !delivery.repo || !delivery.prNumber) {
      return { queued: false };
    }

    const queued = await this.queueReEvaluation(orgId, delivery.repo, delivery.prNumber);
    return { queued: queued > 0 };
  }

  @Cron(CRON_PATTERNS.POLICY_STALE_EVALUATION)
  async detectStaleEvaluations(): Promise<void> {
    const db = getDb();
    const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000);
    const stale = await db
      .select({
        id: policyWebhookDeliveries.id,
        orgId: policyWebhookDeliveries.orgId,
        repo: policyWebhookDeliveries.repo,
        prNumber: policyWebhookDeliveries.prNumber,
        deliveryId: policyWebhookDeliveries.deliveryId,
      })
      .from(policyWebhookDeliveries)
      .where(
        and(
          inArray(policyWebhookDeliveries.evalStatus, ['evaluating', 'retrying']),
          lt(policyWebhookDeliveries.receivedAt, twoMinutesAgo),
        ),
      )
      .limit(50);

    if (stale.length === 0) return;

    logger.warn({ count: stale.length }, 'Found stale evaluations — attempting recovery');

    const byOrg = new Map<string, typeof stale>();
    for (const d of stale) {
      const list = byOrg.get(d.orgId) ?? [];
      list.push(d);
      byOrg.set(d.orgId, list);
    }

    for (const [orgId, deliveries] of byOrg) {
      let recovered = 0;
      let failed = 0;

      for (const d of deliveries) {
        try {
          const requeued = await this.attemptRequeue(d);
          if (requeued) {
            recovered++;
            continue;
          }

          await db
            .update(policyWebhookDeliveries)
            .set({
              evalStatus: 'evaluation_failed',
              evalLastError: 'Stale: evaluation timed out',
              evalCompletedAt: new Date(),
            })
            .where(eq(policyWebhookDeliveries.id, d.id));

          if (d.repo && d.prNumber) {
            const sha = await this.getLatestShaForPr(orgId, d.repo, d.prNumber);
            if (sha) {
              const alertConfig = await this.webhookService.getAlertConfig(orgId);
              if (alertConfig.commitStatusOnFailure) {
                await this.enforcementService
                  .postEvaluationFailedStatuses(orgId, d.repo, sha)
                  .catch((err) => logger.warn({ err, repo: d.repo }, 'Failed to post stale eval commit status'));
              }
            }
          }

          failed++;
        } catch (err) {
          logger.warn({ err, deliveryId: d.id }, 'Failed to process stale delivery');
          failed++;
        }
      }

      if (failed > 0) {
        await this.triggerQueue
          .add(
            'policy-eval-stale',
            {
              type: 'policy_evaluation_stale',
              orgId,
              failedCount: failed,
              recoveredCount: recovered,
              repos: [...new Set(deliveries.filter((d) => d.repo).map((d) => d.repo!))],
            },
            {
              attempts: 1,
              removeOnComplete: { count: 10 },
              removeOnFail: { count: 10 },
            },
          )
          .catch((err) => logger.warn({ err }, 'Failed to queue stale eval notification'));
      }

      if (recovered > 0) {
        logger.info({ orgId, recovered }, 'Auto-recovered stale evaluations');
      }
    }
  }

  private async attemptRequeue(delivery: {
    id: string;
    orgId: string;
    repo: string | null;
    prNumber: number | null;
    deliveryId: string | null;
  }): Promise<boolean> {
    if (!delivery.repo || !delivery.prNumber) return false;

    const sha = await this.getLatestShaForPr(delivery.orgId, delivery.repo, delivery.prNumber);
    if (!sha) return false;

    const db = getDb();
    await db
      .update(policyWebhookDeliveries)
      .set({ evalStatus: 'pending', evalLastError: null })
      .where(eq(policyWebhookDeliveries.id, delivery.id));

    return this.queueEvaluation({
      orgId: delivery.orgId,
      repo: delivery.repo,
      prNumber: delivery.prNumber,
      sha,
      deliveryId: delivery.deliveryId ?? '',
      webhookDeliveryDbId: delivery.id,
    });
  }

  private async getLatestShaForPr(orgId: string, repo: string, prNumber: number): Promise<string | null> {
    const db = getDb();
    const [latest] = await db
      .select({ sha: policyEvaluations.sha })
      .from(policyEvaluations)
      .where(
        and(
          eq(policyEvaluations.orgId, orgId),
          eq(policyEvaluations.repo, repo),
          eq(policyEvaluations.prNumber, prNumber),
        ),
      )
      .orderBy(desc(policyEvaluations.evaluatedAt))
      .limit(1);
    return latest?.sha ?? null;
  }
}
