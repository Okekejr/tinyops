import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Cron } from '@nestjs/schedule';
import { Queue } from 'bullmq';
import { getDb, policyWebhookDeliveries, policyEvaluations } from '@tinyops/db';
import { eq, and, desc, inArray, lt } from 'drizzle-orm';
import { logger } from '../../common/logger';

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
    @InjectQueue('policy-evaluations') private readonly evalQueue: Queue,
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

    let queued = 0;
    for (const d of failedDeliveries) {
      if (!d.repo || !d.prNumber) continue;

      const [latestEval] = await db
        .select({ sha: policyEvaluations.sha })
        .from(policyEvaluations)
        .where(
          and(
            eq(policyEvaluations.orgId, orgId),
            eq(policyEvaluations.repo, d.repo),
            eq(policyEvaluations.prNumber, d.prNumber),
          ),
        )
        .orderBy(desc(policyEvaluations.evaluatedAt))
        .limit(1);

      if (!latestEval?.sha) continue;

      const success = await this.queueEvaluation({
        orgId,
        repo: d.repo,
        prNumber: d.prNumber,
        sha: latestEval.sha,
        deliveryId: d.deliveryId ?? '',
        webhookDeliveryDbId: d.id,
      });
      if (success) queued++;
    }

    return queued;
  }

  @Cron('*/5 * * * *')
  async detectStaleEvaluations(): Promise<void> {
    const db = getDb();
    const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000);
    const stale = await db
      .select({
        id: policyWebhookDeliveries.id,
        orgId: policyWebhookDeliveries.orgId,
        repo: policyWebhookDeliveries.repo,
        prNumber: policyWebhookDeliveries.prNumber,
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

    logger.warn({ count: stale.length }, 'Found stale evaluations — marking as failed');

    for (const d of stale) {
      await db
        .update(policyWebhookDeliveries)
        .set({
          evalStatus: 'evaluation_failed',
          evalLastError: 'Stale: evaluation timed out',
          evalCompletedAt: new Date(),
        })
        .where(eq(policyWebhookDeliveries.id, d.id));
    }
  }
}
