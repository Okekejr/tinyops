import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { PolicyWebhookService } from './policy-webhook.service';
import { logger as rootLogger } from '../../common/logger';
import { QUEUE_NAMES } from '../../common/queue-config';

const log = rootLogger.child({ service: 'PolicyWebhookRetentionProcessor' });

const RETENTION_DAYS = 90;

@Processor(QUEUE_NAMES.POLICY_WEBHOOK_RETENTION, { concurrency: 1, lockDuration: 300_000 })
export class PolicyWebhookRetentionProcessor extends WorkerHost {
  constructor(private readonly policyWebhookService: PolicyWebhookService) {
    super();
  }

  async process(_job: Job): Promise<{ purged: number; timedOut: boolean }> {
    const { deleted: purged, timedOut } = await this.policyWebhookService.deleteOlderThan(RETENTION_DAYS);
    if (purged > 0) {
      log.info({ purged, timedOut, retentionDays: RETENTION_DAYS }, 'Purged old policy webhook deliveries');
    }
    return { purged, timedOut };
  }
}
