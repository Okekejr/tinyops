import { Injectable, Inject, HttpStatus } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { PackSettingsService, type DeploySafetyConfig } from '../packs/pack-settings.service';
import { HealthCheckService } from './health-check.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { AuditWriterService } from '../../common/services/audit-writer.service';
import { AppException } from '../../common/app-exception';
import { DEPLOY_SAFETY_PACK_ID } from '@tinyops/shared';
import { logger as rootLogger } from '../../common/logger';

const log = rootLogger.child({ service: 'DeploySafetyService' });

const YAML_UNSAFE_PATTERN = /[\n"#]|:\s/;
const ROLLBACK_RATE_KEY_PREFIX = 'rollback:rate:';
const ROLLBACK_COOLDOWN_SECONDS = 300;

interface RuleCompletedEvent {
  ruleId: string;
  orgId: string;
  packId: string | null;
  mode: string;
  triggerData: unknown;
}

@Injectable()
export class DeploySafetyService {
  constructor(
    private readonly packSettingsService: PackSettingsService,
    private readonly healthCheckService: HealthCheckService,
    private readonly integrationsService: IntegrationsService,
    private readonly auditWriter: AuditWriterService,
    @InjectQueue('deploy-health-checks') private readonly healthQueue: Queue,
    @Inject('REDIS') private readonly redis: IORedis | null,
  ) {}

  @OnEvent('rule.execution.completed', { async: true })
  async handleRuleCompleted(payload: RuleCompletedEvent): Promise<void> {
    if (payload.packId !== DEPLOY_SAFETY_PACK_ID) return;
    if (payload.mode === 'shadow') return;

    const config = await this.packSettingsService.getConfig<DeploySafetyConfig>(
      payload.orgId,
      DEPLOY_SAFETY_PACK_ID,
    );
    if (!config.healthUrl) return;

    const triggerData = payload.triggerData as Record<string, unknown> | undefined;
    const headCommit = triggerData?.head_commit as Record<string, unknown> | undefined;
    const repo = triggerData?.repository as Record<string, unknown> | undefined;

    try {
      await this.healthQueue.add(
        'check',
        {
          orgId: payload.orgId,
          ruleId: payload.ruleId,
          executionId: '',
          healthUrl: config.healthUrl,
          deployCommit: (headCommit?.id as string)?.slice(0, 7) ?? 'unknown',
          deployAuthor: (headCommit?.author as Record<string, unknown>)?.name ?? 'unknown',
          repo: (repo?.full_name as string) ?? 'unknown',
          slackChannel: config.slackChannel ?? '#deploys',
          attempt: 0,
          maxAttempts: 3,
        },
        {
          delay: (config.delayMinutes ?? 5) * 60 * 1000,
          jobId: `health:${payload.orgId}:${Date.now()}`,
          removeOnComplete: { count: 200 },
          removeOnFail: { count: 500 },
        },
      );
      log.info({ orgId: payload.orgId, delayMinutes: config.delayMinutes ?? 5 }, 'Health check enqueued');
    } catch (err) {
      log.warn({ err, orgId: payload.orgId }, 'Failed to enqueue health check');
    }
  }

  async getPackConfig(orgId: string): Promise<DeploySafetyConfig> {
    return this.packSettingsService.getConfig<DeploySafetyConfig>(orgId, DEPLOY_SAFETY_PACK_ID);
  }

  async updatePackConfig(orgId: string, config: DeploySafetyConfig): Promise<void> {
    if (config.healthUrl) {
      await this.healthCheckService.validateUrl(config.healthUrl);
    }

    if (config.delayMinutes != null && (config.delayMinutes < 1 || config.delayMinutes > 30)) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Delay must be between 1 and 30 minutes',
        status: HttpStatus.BAD_REQUEST,
      });
    }

    for (const [key, value] of Object.entries(config)) {
      if (typeof value === 'string' && ['slackChannel', 'deployBranch', 'vercelProject'].includes(key)) {
        if (YAML_UNSAFE_PATTERN.test(value)) {
          throw new AppException({
            code: 'VALIDATION_FAILED',
            message: `${key} contains invalid characters (newlines, quotes, or YAML special characters are not allowed)`,
            status: HttpStatus.BAD_REQUEST,
            recoveryHint: key === 'slackChannel' && value.startsWith('#')
              ? 'Slack channels should not include the # prefix. Use "deploys" instead of "#deploys".'
              : `Remove special characters from ${key}. Newlines, quotes, # and ": " are not allowed.`,
          });
        }
      }
    }

    await this.packSettingsService.updateConfig(orgId, DEPLOY_SAFETY_PACK_ID, config as Record<string, unknown>);
  }

  async triggerRollback(orgId: string, project: string, userId: string): Promise<{
    success: boolean;
    data?: { deploymentId: string; url: string; note: string };
    error?: string;
  }> {
    if (this.redis) {
      const rateKey = `${ROLLBACK_RATE_KEY_PREFIX}${orgId}`;
      const acquired = await this.redis.set(rateKey, '1', 'EX', ROLLBACK_COOLDOWN_SECONDS, 'NX');
      if (!acquired) {
        return { success: false, error: 'A rollback was triggered recently. Please wait 5 minutes between rollback attempts.' };
      }
    }

    const result = await this.integrationsService.executeAction(orgId, 'vercel', 'rollback', { project });

    await this.auditWriter.write({
      orgId,
      actorId: userId,
      action: 'rollback',
      resourceType: 'deploy-safety',
      resourceId: project,
      resourceName: project,
      metadata: { result },
    });

    if (!result.success) {
      throw new AppException({
        code: 'SERVICE_UNAVAILABLE',
        message: result.error ?? 'Rollback action failed. Try again, or rollback manually in Vercel.',
        status: HttpStatus.BAD_GATEWAY,
        recoverable: true,
      });
    }

    try {
      await this.integrationsService.executeAction(orgId, 'slack', 'send_message', {
        channel: (await this.getPackConfig(orgId)).slackChannel ?? '#deploys',
        message: `Rollback triggered for ${project} by a team member. Previous version is rebuilding (~2-3 min).`,
      });
    } catch {
      log.warn({ orgId }, 'Failed to send rollback Slack notification');
    }

    const data = result.data as Record<string, unknown> | undefined;
    return {
      success: true,
      data: {
        deploymentId: (data?.deploymentId as string) ?? '',
        url: (data?.url as string) ?? '',
        note: (data?.note as string) ?? 'Rebuild in progress',
      },
    };
  }

  async testHealthEndpoint(url: string): Promise<{
    healthy: boolean;
    statusCode: number | null;
    responseTimeMs: number;
    error?: string;
    bodyPreview?: string;
  }> {
    return this.healthCheckService.check(url, 10_000);
  }
}
