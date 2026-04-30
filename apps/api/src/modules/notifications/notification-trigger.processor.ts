import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { NotificationsService } from './notifications.service';
import { RecipientResolver } from './recipient-resolver';
import { logger } from '../../common/logger';

interface RuleFailureTrigger {
  type: 'rule_failure';
  orgId: string;
  ruleId: string;
  ruleName: string;
  errorMessage: string;
  failedAt: string;
  failureCount: number;
  circuitBreakerTripped?: boolean;
  ruleCreatorId?: string;
}

type TriggerData = RuleFailureTrigger;

@Processor('notification-triggers', { concurrency: 5 })
export class NotificationTriggerProcessor extends WorkerHost {
  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly recipientResolver: RecipientResolver,
  ) {
    super();
  }

  async process(job: Job<TriggerData>): Promise<void> {
    const data = job.data;

    switch (data.type) {
      case 'rule_failure':
        await this.handleRuleFailure(data);
        break;
      default:
        logger.warn({ type: (data as any).type }, 'Unknown notification trigger type');
    }
  }

  private async handleRuleFailure(data: RuleFailureTrigger): Promise<void> {
    const frontendUrl = process.env.FRONTEND_URL ?? 'https://tinyops.cc';

    await this.notificationsService.notify({
      orgId: data.orgId,
      category: 'rule_alerts',
      title: `Rule failed: ${data.ruleName}`,
      body: data.errorMessage.slice(0, 200),
      actionUrl: `${frontendUrl}/rules/${data.ruleId}`,
      resourceType: 'rule',
      resourceId: data.ruleId,
      severity: data.circuitBreakerTripped ? 'danger' : 'warning',
      recipients: await this.recipientResolver.resolve(data.orgId, 'rule_alerts', {
        ruleCreatorId: data.ruleCreatorId,
      }),
      emailTemplateId: 'rule-alert',
      emailSubject: `Rule failed: ${data.ruleName}`,
      emailData: {
        ruleName: data.ruleName,
        errorMessage: data.errorMessage,
        failedAt: data.failedAt,
        failureCount: data.failureCount,
        circuitBreakerTripped: data.circuitBreakerTripped ?? false,
        ruleId: data.ruleId,
        appUrl: frontendUrl,
      },
      suppressionKey: `rule-failure:${data.ruleId}`,
      suppressionWindowMs: 3_600_000,
    });

    logger.info(
      { ruleId: data.ruleId, orgId: data.orgId },
      'Rule failure notification processed',
    );
  }
}
