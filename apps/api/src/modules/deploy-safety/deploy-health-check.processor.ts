import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { Job } from 'bullmq';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { HealthCheckService } from './health-check.service';
import { PackSettingsService, type DeploySafetyConfig } from '../packs/pack-settings.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { DEPLOY_SAFETY_PACK_ID } from '@tinyops/shared';
import { logger as rootLogger } from '../../common/logger';
import { appConfig } from '../../common/app-config';
import { QUEUE_NAMES } from '../../common/queue-config';

const log = rootLogger.child({ service: 'DeployHealthCheckProcessor' });

export interface DeployHealthCheckJob {
  orgId: string;
  ruleId: string;
  executionId: string;
  healthUrl: string;
  deployCommit: string;
  deployAuthor: string;
  repo: string;
  slackChannel: string;
  attempt: number;
  maxAttempts: number;
}

@Injectable()
@Processor(QUEUE_NAMES.DEPLOY_HEALTH_CHECKS, { concurrency: 3 })
export class DeployHealthCheckProcessor extends WorkerHost {
  constructor(
    private readonly healthCheckService: HealthCheckService,
    private readonly packSettingsService: PackSettingsService,
    private readonly integrationsService: IntegrationsService,
    @InjectQueue(QUEUE_NAMES.DEPLOY_HEALTH_CHECKS) private readonly healthQueue: Queue,
  ) {
    super();
  }

  async process(job: Job<DeployHealthCheckJob>): Promise<void> {
    const data = job.data;

    const config = await this.packSettingsService.getConfig<DeploySafetyConfig>(
      data.orgId,
      DEPLOY_SAFETY_PACK_ID,
    );
    if (!config.healthUrl) {
      log.info({ orgId: data.orgId, jobId: job.id }, 'Health URL removed since job was enqueued, skipping');
      return;
    }

    log.info(
      { orgId: data.orgId, healthUrl: data.healthUrl, attempt: data.attempt },
      'Running deploy health check',
    );

    const result = await this.healthCheckService.check(data.healthUrl);

    if (result.healthy) {
      log.info(
        { orgId: data.orgId, statusCode: result.statusCode, responseTimeMs: result.responseTimeMs },
        'Health check passed',
      );
      return;
    }

    const nextAttempt = data.attempt + 1;

    if (nextAttempt < data.maxAttempts) {
      log.warn(
        { orgId: data.orgId, statusCode: result.statusCode, attempt: data.attempt, maxAttempts: data.maxAttempts },
        'Health check failed, scheduling retry',
      );
      await this.healthQueue.add(
        'check',
        { ...data, attempt: nextAttempt },
        {
          delay: 60_000,
          jobId: `health:${data.orgId}:${Date.now()}`,
          removeOnComplete: { count: 200 },
          removeOnFail: { count: 500 },
        },
      );
      return;
    }

    log.error(
      { orgId: data.orgId, statusCode: result.statusCode, attempt: data.attempt },
      'Health check failed after all attempts',
    );

    await this.sendSlackAlert(data, result);
  }

  private async sendSlackAlert(
    data: DeployHealthCheckJob,
    result: { statusCode: number | null; responseTimeMs: number; error?: string },
  ): Promise<void> {
    if (!data.slackChannel) return;

    const totalMinutes = data.maxAttempts * 1;
    const statusText = result.error ?? `${result.statusCode} (expected 2xx)`;
    const dashboardUrl = `${appConfig.frontendUrl}/dashboard/deploy-safety`;

    const message = [
      'Health check failed after deploy',
      `• Repo: ${data.repo}`,
      `• Commit: ${data.deployCommit} by ${data.deployAuthor}`,
      `• Health URL: ${data.healthUrl}`,
      `• Status: ${statusText}`,
      `• Response time: ${result.responseTimeMs}ms`,
      `• Checked ${data.maxAttempts} times over ~${totalMinutes} minutes`,
      `→ <${dashboardUrl}|Rollback in TinyOps>`,
    ].join('\n');

    try {
      await this.integrationsService.executeAction(
        data.orgId,
        'slack',
        'send_message',
        { channel: data.slackChannel, message },
      );
    } catch (err) {
      log.warn({ err, orgId: data.orgId }, 'Failed to send health check Slack alert');
    }
  }
}
