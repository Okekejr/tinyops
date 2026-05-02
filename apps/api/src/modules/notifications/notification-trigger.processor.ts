import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { NotificationsService } from './notifications.service';
import { RecipientResolver } from './recipient-resolver';
import { logger } from '../../common/logger';
import { appConfig } from '../../common/app-config';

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

interface SystemAlertTrigger {
  type: 'system_alert';
  orgId: string;
  title: string;
  body: string;
  severity: 'warning' | 'danger' | 'success';
}

interface PolicyEvaluationFailureTrigger {
  type: 'policy_evaluation_failure';
  orgId: string;
  policyId: string;
  policySlug: string;
  policyName: string;
  repo: string;
  prNumber: number;
  sha: string;
  errorMessage: string;
  failedAt: string;
  batchFailedCount: number;
  batchAttemptedCount: number;
  isCritical: boolean;
}

interface PolicyEvaluationFailedTrigger {
  type: 'policy_evaluation_failed';
  orgId: string;
  repo: string;
  prNumber: number;
  sha: string;
  errorMessage: string;
  retryAttempts: number;
}

type TriggerData = RuleFailureTrigger | SystemAlertTrigger | PolicyEvaluationFailureTrigger | PolicyEvaluationFailedTrigger;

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
      case 'system_alert':
        await this.handleSystemAlert(data as SystemAlertTrigger);
        break;
      case 'policy_evaluation_failure':
        await this.handlePolicyEvaluationFailure(data as PolicyEvaluationFailureTrigger);
        break;
      case 'policy_evaluation_failed':
        await this.handlePolicyEvaluationRetryExhausted(data as PolicyEvaluationFailedTrigger);
        break;
      default:
        logger.warn({ type: (data as any).type }, 'Unknown notification trigger type');
    }
  }

  private async handleRuleFailure(data: RuleFailureTrigger): Promise<void> {
    const frontendUrl = appConfig.frontendUrl;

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

  private async handleSystemAlert(data: SystemAlertTrigger): Promise<void> {
    const frontendUrl = appConfig.frontendUrl;

    await this.notificationsService.notify({
      orgId: data.orgId,
      category: 'system_alerts',
      title: data.title,
      body: data.body,
      actionUrl: `${frontendUrl}/dashboard/pr-health`,
      resourceType: 'system',
      resourceId: 'pr-health-monitoring',
      severity: data.severity,
      recipients: await this.recipientResolver.resolve(data.orgId, 'system_alerts'),
      emailTemplateId: 'system-alert',
      emailSubject: data.title,
      emailData: {
        title: data.title,
        body: data.body,
        appUrl: frontendUrl,
      },
      suppressionKey: data.severity === 'success'
        ? `system-recovery:${data.orgId}`
        : `system-alert:pr-health:${data.orgId}`,
      suppressionWindowMs: 3_600_000,
    });

    logger.info({ orgId: data.orgId }, 'System alert notification processed');
  }

  private async handlePolicyEvaluationFailure(
    data: PolicyEvaluationFailureTrigger,
  ): Promise<void> {
    const frontendUrl = appConfig.frontendUrl;

    const severity = data.isCritical ? 'danger' : 'warning';
    const title = data.isCritical
      ? `Enforcement degraded: ${data.batchFailedCount} of ${data.batchAttemptedCount} policies failed`
      : `Policy evaluation error: ${data.policySlug}`;

    await this.notificationsService.notify({
      orgId: data.orgId,
      category: 'policy_violations',
      title,
      body: `${data.policySlug} failed to evaluate on ${data.repo} #${data.prNumber}. ${data.errorMessage.slice(0, 150)}`,
      actionUrl: `${frontendUrl}/policies/${data.policyId}`,
      resourceType: 'policy',
      resourceId: data.policyId,
      severity,
      recipients: await this.recipientResolver.resolve(
        data.orgId,
        'policy_violations',
      ),
      emailTemplateId: 'policy-evaluation-error',
      emailSubject: title,
      emailData: {
        severity,
        policyName: data.policyName ?? data.policySlug,
        repoName: data.repo,
        prNumber: data.prNumber,
        errorMessage: data.errorMessage,
        failedCount: data.batchFailedCount,
        attemptedCount: data.batchAttemptedCount,
        isCritical: data.isCritical,
        appUrl: frontendUrl,
      },
      suppressionKey: `policy-eval-failure:${data.policyId}`,
      suppressionWindowMs: 3_600_000,
    });

    logger.info(
      { policyId: data.policyId, orgId: data.orgId, isCritical: data.isCritical },
      'Policy evaluation failure notification processed',
    );
  }

  private async handlePolicyEvaluationRetryExhausted(data: PolicyEvaluationFailedTrigger): Promise<void> {
    const frontendUrl = process.env.FRONTEND_URL ?? 'https://tinyops.cc';

    await this.notificationsService.notify({
      orgId: data.orgId,
      category: 'integration_issues',
      title: `Policy check failed: ${data.repo}#${data.prNumber}`,
      body: `Policy check failed after ${data.retryAttempts} retries. Error: ${data.errorMessage.slice(0, 200)}. This PR may merge without enforcement.`,
      actionUrl: `${frontendUrl}/settings?tab=webhooks&filter=evaluation_failed`,
      resourceType: 'policy_evaluation',
      resourceId: `${data.repo}#${data.prNumber}`,
      severity: 'danger',
      recipients: await this.recipientResolver.resolve(data.orgId, 'integration_issues'),
      emailTemplateId: 'policy-evaluation-failed',
      emailSubject: `Policy check failed: ${data.repo}#${data.prNumber}`,
      emailData: {
        repo: data.repo,
        prNumber: data.prNumber,
        sha: data.sha.slice(0, 7),
        errorMessage: data.errorMessage,
        retryAttempts: data.retryAttempts,
        appUrl: frontendUrl,
      },
      suppressionKey: `eval-failure:${data.orgId}:${data.repo}:${data.prNumber}`,
      suppressionWindowMs: 3_600_000,
    });

    logger.info(
      { orgId: data.orgId, repo: data.repo, prNumber: data.prNumber },
      'Policy evaluation retry exhaustion notification processed',
    );
  }
}
