import { Processor, WorkerHost } from '@nestjs/bullmq';
import { InjectQueue } from '@nestjs/bullmq';
import { Job, Queue } from 'bullmq';
import { EnforcementService } from './enforcement.service';
import { PolicyWebhookService } from './policy-webhook.service';
import { logger } from '../../common/logger';
import { QUEUE_NAMES } from '../../common/queue-config';
import type { PolicyEvaluationJobData } from './policy-evaluation-queue.service';
import type { EvaluationAttempt } from '@tinyops/shared';

const log = logger.child({ service: 'PolicyEvaluationProcessor' });

@Processor(QUEUE_NAMES.POLICY_EVALUATIONS, { concurrency: 5 })
export class PolicyEvaluationProcessor extends WorkerHost {
  constructor(
    private readonly enforcementService: EnforcementService,
    private readonly webhookService: PolicyWebhookService,
    @InjectQueue(QUEUE_NAMES.NOTIFICATION_TRIGGERS) private readonly triggerQueue: Queue,
  ) {
    super();
  }

  async process(job: Job<PolicyEvaluationJobData>): Promise<void> {
    const { orgId, repo, prNumber, sha, webhookDeliveryDbId } = job.data;
    const attemptNumber = job.attemptsMade + 1;
    const maxAttempts = job.opts.attempts ?? 3;
    const attemptStart = new Date();

    log.info(
      { orgId, repo, prNumber, sha: sha.slice(0, 7), attempt: attemptNumber, maxAttempts },
      'Processing policy evaluation job',
    );

    const evalStatus = attemptNumber === 1 ? 'evaluating' : 'retrying';
    await this.webhookService.updateDeliveryEvalStatus(webhookDeliveryDbId, {
      evalStatus,
      evalAttempts: attemptNumber,
      evalMaxAttempts: maxAttempts,
    });

    if (attemptNumber > 1) {
      await this.enforcementService.postRetryPendingStatuses(orgId, repo, sha, attemptNumber, maxAttempts);
    }

    try {
      const batch = await this.enforcementService.evaluatePoliciesForPR(orgId, repo, prNumber, sha);

      if (batch.results.length === 0 && batch.attempted > 0) {
        throw new Error(
          `All ${batch.attempted} policy evaluations failed (returned 0 results). ` +
          `This indicates a systemic failure (GitHub API down, auth issue, etc).`,
        );
      }

      const attemptRecord: EvaluationAttempt = {
        attempt: attemptNumber,
        startedAt: attemptStart.toISOString(),
        completedAt: new Date().toISOString(),
        durationMs: Date.now() - attemptStart.getTime(),
        status: 'success',
        error: null,
        backoffMs: null,
      };

      await this.webhookService.updateDeliveryEvalStatus(webhookDeliveryDbId, {
        evalStatus: 'evaluated',
        evalAttempts: attemptNumber,
        evalMaxAttempts: maxAttempts,
        evalCompletedAt: new Date(),
        evalLastError: null,
        commitStatusPosted: 'posted',
      }, attemptRecord);

      log.info(
        { orgId, repo, prNumber, resultCount: batch.results.length, failed: batch.failed, attempt: attemptNumber },
        'Policy evaluation completed',
      );
    } catch (error) {
      const err = error as Error;
      const isLastAttempt = attemptNumber >= maxAttempts;
      const nextBackoff = isLastAttempt ? null : Math.pow(2, attemptNumber) * 2000;

      const attemptRecord: EvaluationAttempt = {
        attempt: attemptNumber,
        startedAt: attemptStart.toISOString(),
        completedAt: new Date().toISOString(),
        durationMs: Date.now() - attemptStart.getTime(),
        status: 'failed',
        error: err.message,
        backoffMs: nextBackoff,
      };

      if (isLastAttempt) {
        await this.handleRetriesExhausted(job.data, err, attemptRecord);
      } else {
        await this.webhookService.updateDeliveryEvalStatus(webhookDeliveryDbId, {
          evalStatus: 'retrying',
          evalAttempts: attemptNumber,
          evalMaxAttempts: maxAttempts,
          evalLastError: err.message,
          evalNextRetryAt: nextBackoff ? new Date(Date.now() + nextBackoff) : null,
        }, attemptRecord);
      }

      log.warn(
        { orgId, repo, prNumber, error: err.message, attempt: attemptNumber, isLastAttempt },
        'Policy evaluation attempt failed',
      );

      throw error;
    }
  }

  private async handleRetriesExhausted(
    data: PolicyEvaluationJobData,
    error: Error,
    lastAttempt: EvaluationAttempt,
  ): Promise<void> {
    const { orgId, repo, prNumber, sha, webhookDeliveryDbId } = data;

    await this.webhookService.updateDeliveryEvalStatus(webhookDeliveryDbId, {
      evalStatus: 'evaluation_failed',
      evalCompletedAt: new Date(),
      evalLastError: error.message,
      commitStatusPosted: 'error',
    }, lastAttempt);

    try {
      await this.enforcementService.postEvaluationFailedStatuses(orgId, repo, sha);
    } catch (statusErr) {
      log.error({ err: statusErr, orgId, repo, sha }, 'Failed to post evaluation-failed commit statuses');
    }

    await this.triggerQueue.add('policy-eval-failed', {
      type: 'policy_evaluation_failed',
      orgId,
      repo,
      prNumber,
      sha,
      errorMessage: error.message,
      retryAttempts: 3,
    }, {
      attempts: 1,
      removeOnComplete: { count: 10 },
      removeOnFail: { count: 10 },
    }).catch((err) => {
      log.warn({ err }, 'Failed to queue evaluation failure notification');
    });

    log.error(
      { orgId, repo, prNumber, sha: sha.slice(0, 7), error: error.message },
      'Policy evaluation retries exhausted',
    );
  }
}
