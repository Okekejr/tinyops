import { Processor, WorkerHost } from '@nestjs/bullmq';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { Job } from 'bullmq';
import { NotificationsService } from './notifications.service';
import { RecipientResolver } from './recipient-resolver';
import { SuppressionService } from './suppression.service';
import { ProcessorHeartbeatService } from './processor-heartbeat.service';
import { logger } from '../../common/logger';
import { appConfig } from '../../common/app-config';
import { getDb, executions, rules, notificationDeliveryLog } from '@tinyops/db';
import { eq, and, gte, sql } from 'drizzle-orm';
import { AppException } from '../../common/app-exception';
import { NOTIFICATION_CATEGORIES } from '@tinyops/shared';
import { QUEUE_NAMES } from '../../common/queue-config';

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

interface PolicyViolationTrigger {
  type: 'policy_violation';
  orgId: string;
  policyId: string;
  policyName: string;
  policySlug: string;
  repo: string;
  prNumber: number;
  enforcementLevel: string;
  violationMessage: string;
}

interface CostGuardAlertTrigger {
  type: 'cost_guard_alert';
  orgId: string;
  budgetName: string;
  currentSpend: string;
  budgetLimit: string;
  percentage: number;
  topServices: string[];
  severity: 'warning' | 'danger';
}

interface DeploySafetyAlertTrigger {
  type: 'deploy_safety_alert';
  orgId: string;
  deployerName: string;
  serviceName: string;
  environment: string;
  commitSha: string;
  riskReason: string;
  deployedAt: string;
  severity: 'warning' | 'danger';
}

interface PolicyEvaluationStaleTrigger {
  type: 'policy_evaluation_stale';
  orgId: string;
  failedCount: number;
  recoveredCount: number;
  repos: string[];
}

interface ExecutionTimeoutTrigger {
  type: 'execution_timeout';
  orgId: string;
  ruleId: string;
  ruleName: string;
  timeoutCount: number;
}

interface RuleRecoveredTrigger {
  type: 'rule_recovered';
  orgId: string;
  ruleId: string;
  ruleName: string;
  previousStatus: string;
}

interface SchedulerRegistrationFailedTrigger {
  type: 'scheduler_registration_failed';
  orgId: string;
  ruleId: string;
  ruleName: string;
}

interface DataUnavailableWarningTrigger {
  type: 'data_unavailable_warning';
  orgId: string;
  policyId: string;
  policyName: string;
  repo: string;
  prNumber: number;
  sha: string;
  behavior: string;
  affectedProviders: string[];
  unavailableChecks: string[];
  passed: boolean;
  enforcementLevel: string;
  retryAttempts: number;
}

interface PartialScanTrigger {
  type: 'partial_scan';
  orgId: string;
  repo: string;
  scannedCount: number;
  totalCount: number;
}

type TriggerData =
  | RuleFailureTrigger
  | SystemAlertTrigger
  | PolicyEvaluationFailureTrigger
  | PolicyEvaluationFailedTrigger
  | PolicyViolationTrigger
  | CostGuardAlertTrigger
  | DeploySafetyAlertTrigger
  | PolicyEvaluationStaleTrigger
  | ExecutionTimeoutTrigger
  | RuleRecoveredTrigger
  | SchedulerRegistrationFailedTrigger
  | DataUnavailableWarningTrigger
  | PartialScanTrigger;

const DELIVERY_LOG_DEGRADATION_THRESHOLD_MS = 300_000;
const DEGRADATION_THROTTLE_MS = 60_000;

@Processor(QUEUE_NAMES.NOTIFICATION_TRIGGERS, { concurrency: 5 })
export class NotificationTriggerProcessor extends WorkerHost {
  private readonly degradationThrottleMap = new Map<string, number>();

  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly recipientResolver: RecipientResolver,
    private readonly suppressionService: SuppressionService,
    private readonly heartbeat: ProcessorHeartbeatService,
    private readonly eventEmitter: EventEmitter2,
  ) {
    super();
  }

  private shouldEmitDegradation(orgId: string): boolean {
    const lastEmitted = this.degradationThrottleMap.get(orgId) ?? 0;
    if (Date.now() - lastEmitted < DEGRADATION_THROTTLE_MS) return false;
    this.degradationThrottleMap.set(orgId, Date.now());
    return true;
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
      case 'policy_violation':
        await this.handlePolicyViolation(data as PolicyViolationTrigger);
        break;
      case 'cost_guard_alert':
        await this.handleCostGuardAlert(data as CostGuardAlertTrigger);
        break;
      case 'deploy_safety_alert':
        await this.handleDeploySafetyAlert(data as DeploySafetyAlertTrigger);
        break;
      case 'policy_evaluation_stale':
        await this.handlePolicyEvaluationStale(data as PolicyEvaluationStaleTrigger);
        break;
      case 'execution_timeout':
        await this.handleExecutionTimeout(data as ExecutionTimeoutTrigger);
        break;
      case 'rule_recovered':
        await this.handleRuleRecovered(data as RuleRecoveredTrigger);
        break;
      case 'scheduler_registration_failed':
        await this.handleSchedulerRegistrationFailed(data as SchedulerRegistrationFailedTrigger);
        break;
      case 'data_unavailable_warning':
        await this.handleDataUnavailableWarning(data as DataUnavailableWarningTrigger);
        break;
      case 'partial_scan':
        await this.handlePartialScan(data as PartialScanTrigger);
        break;
      default:
        logger.warn({ type: (data as any).type }, 'Unknown notification trigger type');
    }

    await this.heartbeat.beat(QUEUE_NAMES.NOTIFICATION_TRIGGERS);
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
    const frontendUrl = appConfig.frontendUrl;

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

  private async handlePolicyViolation(data: PolicyViolationTrigger): Promise<void> {
    const frontendUrl = appConfig.frontendUrl;
    const severity = data.enforcementLevel === 'block' ? 'danger' as const : 'warning' as const;

    await this.notificationsService.notify({
      orgId: data.orgId,
      category: 'policy_violations',
      title: `Policy violated: ${data.policyName}`,
      body: data.violationMessage.slice(0, 200),
      actionUrl: `${frontendUrl}/policies/${data.policyId}`,
      resourceType: 'policy',
      resourceId: data.policyId,
      severity,
      recipients: await this.recipientResolver.resolve(data.orgId, 'policy_violations'),
      emailTemplateId: 'policy-violation',
      emailSubject: `Policy violated: ${data.policyName}`,
      emailData: {
        severity,
        policyName: data.policyName,
        repoName: data.repo,
        prNumber: data.prNumber,
        enforcementLevel: data.enforcementLevel,
        violationMessage: data.violationMessage,
        appUrl: frontendUrl,
      },
      suppressionKey: `policy-violation:${data.policyId}`,
      suppressionWindowMs: 3_600_000,
    });

    logger.info(
      { policyId: data.policyId, orgId: data.orgId },
      'Policy violation notification processed',
    );
  }

  private async handleCostGuardAlert(data: CostGuardAlertTrigger): Promise<void> {
    const frontendUrl = appConfig.frontendUrl;

    await this.notificationsService.notify({
      orgId: data.orgId,
      category: 'cost_guard',
      title: `Budget alert: ${data.budgetName} at ${data.percentage}%`,
      body: `${data.currentSpend} of ${data.budgetLimit} used.`,
      actionUrl: `${frontendUrl}/dashboard/cost-guard`,
      resourceType: 'cost_guard',
      resourceId: `budget:${data.budgetName}`,
      severity: data.severity,
      recipients: await this.recipientResolver.resolve(data.orgId, 'cost_guard'),
      emailTemplateId: 'cost-guard-alert',
      emailSubject: `Budget threshold exceeded: ${data.budgetName}`,
      emailData: {
        severity: data.severity,
        budgetName: data.budgetName,
        currentSpend: data.currentSpend,
        budgetLimit: data.budgetLimit,
        percentage: data.percentage,
        topServices: data.topServices,
        appUrl: frontendUrl,
      },
      suppressionKey: `cost-guard:${data.orgId}:${data.budgetName}`,
      suppressionWindowMs: 6 * 3_600_000,
    });

    logger.info({ orgId: data.orgId, budgetName: data.budgetName }, 'Cost guard alert processed');
  }

  private async handleDeploySafetyAlert(data: DeploySafetyAlertTrigger): Promise<void> {
    const frontendUrl = appConfig.frontendUrl;

    await this.notificationsService.notify({
      orgId: data.orgId,
      category: 'deploy_safety',
      title: `Deploy risk: ${data.serviceName} → ${data.environment}`,
      body: data.riskReason.slice(0, 200),
      actionUrl: `${frontendUrl}/dashboard/deploy-safety`,
      resourceType: 'deploy_safety',
      resourceId: `deploy:${data.commitSha}`,
      severity: data.severity,
      recipients: await this.recipientResolver.resolve(data.orgId, 'deploy_safety'),
      emailTemplateId: 'deploy-safety-alert',
      emailSubject: `Deployment needs attention: ${data.serviceName}`,
      emailData: {
        severity: data.severity,
        deployerName: data.deployerName,
        serviceName: data.serviceName,
        environment: data.environment,
        commitSha: data.commitSha,
        riskReason: data.riskReason,
        deployedAt: data.deployedAt,
        appUrl: frontendUrl,
      },
      suppressionKey: `deploy-safety:${data.orgId}:${data.commitSha}`,
      suppressionWindowMs: 3_600_000,
    });

    logger.info({ orgId: data.orgId, serviceName: data.serviceName }, 'Deploy safety alert processed');
  }

  private async handlePolicyEvaluationStale(data: PolicyEvaluationStaleTrigger): Promise<void> {
    const frontendUrl = appConfig.frontendUrl;
    const repoList = data.repos.slice(0, 3).join(', ') + (data.repos.length > 3 ? ` +${data.repos.length - 3} more` : '');

    await this.notificationsService.notify({
      orgId: data.orgId,
      category: 'integration_issues',
      title: `${data.failedCount} policy check${data.failedCount > 1 ? 's' : ''} timed out`,
      body: `Pull requests on ${repoList} are waiting for policy checks that got stuck. ${data.recoveredCount > 0 ? `${data.recoveredCount} auto-recovered. ` : ''}Merging is blocked until checks pass or are re-run.`,
      actionUrl: `${frontendUrl}/settings?tab=security&filter=evaluation_failed`,
      resourceType: 'policy_evaluation',
      resourceId: `stale-batch-${Date.now()}`,
      severity: 'warning',
      recipients: await this.recipientResolver.resolve(data.orgId, 'integration_issues'),
      suppressionKey: `stale-eval-batch:${data.orgId}`,
      suppressionWindowMs: 30 * 60 * 1000,
    });

    logger.info({ orgId: data.orgId, failedCount: data.failedCount }, 'Stale evaluation notification processed');
  }

  private async handleExecutionTimeout(data: ExecutionTimeoutTrigger): Promise<void> {
    const frontendUrl = appConfig.frontendUrl;
    const recentTimeouts = await this.countRecentTimeouts(data.ruleId);
    const isEscalated = recentTimeouts >= 3;

    await this.notificationsService.notify({
      orgId: data.orgId,
      category: 'rule_alerts',
      title: isEscalated
        ? `Rule "${data.ruleName}" keeps timing out`
        : `Rule "${data.ruleName}" timed out`,
      body: isEscalated
        ? `Your rule "${data.ruleName}" couldn't finish ${recentTimeouts} times in the last 24 hours. This usually means your connected service (like GitHub) is slow or rejecting requests. Check your integration connections to resolve this.`
        : `Your rule "${data.ruleName}" didn't complete in time. This usually resolves on its own — the rule will run again at its next scheduled time. If it keeps happening, check your integrations.`,
      actionUrl: `${frontendUrl}/rules/${data.ruleId}?tab=activity`,
      resourceType: 'rule',
      resourceId: data.ruleId,
      severity: isEscalated ? 'danger' : 'warning',
      recipients: await this.recipientResolver.resolve(data.orgId, 'rule_alerts'),
      suppressionKey: `execution-timeout:${data.ruleId}`,
      suppressionWindowMs: isEscalated ? 6 * 3_600_000 : 3_600_000,
    });

    logger.info({ ruleId: data.ruleId, isEscalated }, 'Execution timeout notification processed');
  }

  private async handleRuleRecovered(data: RuleRecoveredTrigger): Promise<void> {
    const frontendUrl = appConfig.frontendUrl;

    await this.notificationsService.notify({
      orgId: data.orgId,
      category: 'rule_alerts',
      title: `Rule "${data.ruleName}" is working again`,
      body: `Previously ${data.previousStatus === 'timeout' ? 'timing out' : 'failing'}, this rule has now completed successfully.`,
      actionUrl: `${frontendUrl}/rules/${data.ruleId}`,
      resourceType: 'rule',
      resourceId: data.ruleId,
      severity: 'success',
      recipients: await this.recipientResolver.resolve(data.orgId, 'rule_alerts'),
      suppressionKey: `rule-recovery:${data.ruleId}`,
      suppressionWindowMs: 6 * 3_600_000,
    });

    logger.info({ ruleId: data.ruleId }, 'Rule recovery notification processed');
  }

  private async handleSchedulerRegistrationFailed(data: SchedulerRegistrationFailedTrigger): Promise<void> {
    const frontendUrl = appConfig.frontendUrl;

    await this.notificationsService.notify({
      orgId: data.orgId,
      category: 'rule_alerts',
      title: `Rule "${data.ruleName}" could not be scheduled`,
      body: 'This rule was saved but could not be registered with the scheduler. It won\'t fire until scheduling recovers. You can retry from the rule page.',
      actionUrl: `${frontendUrl}/rules/${data.ruleId}`,
      resourceType: 'rule',
      resourceId: data.ruleId,
      severity: 'warning',
      recipients: await this.recipientResolver.resolve(data.orgId, 'rule_alerts'),
      suppressionKey: `scheduler-fail:${data.ruleId}`,
      suppressionWindowMs: 3_600_000,
    });

    logger.info({ ruleId: data.ruleId }, 'Scheduler registration failed notification processed');
  }

  private async countRecentTimeouts(ruleId: string): Promise<number> {
    const db = getDb();
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [result] = await db
      .select({ count: sql<number>`count(*)` })
      .from(executions)
      .where(
        and(
          eq(executions.ruleId, ruleId),
          eq(executions.status, 'timeout'),
          gte(executions.completedAt, since),
        ),
      );
    return Number(result?.count ?? 0);
  }

  @OnEvent('rule.execution.completed', { async: true })
  async handleRuleExecutionCompleted(payload: {
    ruleId: string;
    orgId: string;
    mode: string;
    conditionData?: unknown;
    conditionConfig?: Record<string, unknown> | null;
    actionResult?: Record<string, unknown>;
  }) {
    try {
      if (payload.mode !== 'live') return;
      if (!payload.conditionConfig) return;
      if (payload.actionResult?.gracePeriod === true) return;

      const db = getDb();
      const [rule] = await db.select({ name: rules.name }).from(rules).where(eq(rules.id, payload.ruleId)).limit(1);
      if (!rule) return;

      const body = this.buildRuleNotificationBody(
        { name: rule.name, conditionConfig: payload.conditionConfig },
        payload.conditionData,
      );

      const { suppressed } = await this.suppressionService.isSuppressed(
        payload.orgId,
        'rule-success',
        payload.ruleId,
        3_600_000,
      );
      if (suppressed) return;

      const title = `Rule "${rule.name}" triggered`;
      const result = await this.notificationsService.notify({
        orgId: payload.orgId,
        category: 'rule_alerts',
        title,
        body,
        actionUrl: `/rules/${payload.ruleId}`,
        resourceType: 'rule',
        resourceId: payload.ruleId,
        severity: 'info',
        recipients: await this.recipientResolver.resolve(payload.orgId, 'rule_alerts'),
      });

      await db.insert(notificationDeliveryLog).values({
        orgId: payload.orgId,
        triggerType: 'rule_execution_completed',
        category: 'rule_alerts',
        title,
        resourceType: 'rule',
        resourceId: payload.ruleId,
        status: 'sent',
        recipientCount: result.sent,
      }).then(() => {
        this.heartbeat.markDeliveryLogHealthy(payload.orgId).catch(() => void 0);
        if (this.degradationThrottleMap.has(payload.orgId)) {
          this.degradationThrottleMap.delete(payload.orgId);
          this.eventEmitter.emit('system.recovered', {
            orgId: payload.orgId,
            type: 'notification-delivery-log-recovered',
          });
        }
      }).catch((logErr) => {
        logger.error({ error: String(logErr), orgId: payload.orgId }, 'Failed to write notification delivery log');
        this.heartbeat.incrementDeliveryLogFailures(payload.orgId).catch(() => void 0);
        this.heartbeat.getDeliveryLogLastSuccess(payload.orgId)
          .then((lastSuccess) => {
            if (lastSuccess && Date.now() - lastSuccess > DELIVERY_LOG_DEGRADATION_THRESHOLD_MS) {
              if (this.shouldEmitDegradation(payload.orgId)) {
                this.eventEmitter.emit('system.degraded', {
                  orgId: payload.orgId,
                  type: 'notification-delivery-log',
                  message: 'Audit logging temporarily interrupted — delivery records may have gaps',
                });
              }
            }
          })
          .catch(() => void 0);
      });

      logger.info({ ruleId: payload.ruleId, orgId: payload.orgId }, 'Rule execution notification sent');
    } catch (err) {
      logger.error({ error: String(err), ruleId: payload.ruleId, orgId: payload.orgId }, 'handleRuleExecutionCompleted failed');

      const db = getDb();
      await db.insert(notificationDeliveryLog).values({
        orgId: payload.orgId,
        triggerType: 'rule_execution_completed',
        category: 'rule_alerts',
        title: 'Rule execution notification',
        resourceType: 'rule',
        resourceId: payload.ruleId,
        status: 'failed',
        errorMessage: String(err),
      }).then(() => {
        this.heartbeat.markDeliveryLogHealthy(payload.orgId).catch(() => void 0);
      }).catch((logErr) => {
        logger.error({ error: String(logErr), orgId: payload.orgId }, 'Failed to write notification delivery log');
        this.heartbeat.incrementDeliveryLogFailures(payload.orgId).catch(() => void 0);
      });
    }
  }

  async processTestTrigger(orgId: string, userId: string, category: string): Promise<void> {
    const validCategories: readonly string[] = Object.values(NOTIFICATION_CATEGORIES);

    if (!validCategories.includes(category)) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: `Invalid notification category: ${category}`,
        status: 400,
      });
    }

    const displayCategory = category.replace(/_/g, ' ');
    const title = `[Test] ${displayCategory} notification`;

    const resourceId = `test-${Date.now()}`;

    await this.notificationsService.notify({
      orgId,
      category,
      title,
      body: 'This is a test notification to verify your notification pipeline is working.',
      actionUrl: '/settings/notifications',
      resourceType: 'test',
      resourceId,
      severity: 'info',
      recipients: [{ userId, email: '', role: 'owner' }],
    });

    const db = getDb();
    await db.insert(notificationDeliveryLog).values({
      orgId,
      triggerType: `test_${category}`,
      category,
      title,
      resourceType: 'test',
      resourceId,
      status: 'sent',
      recipientCount: 1,
    }).then(() => {
      this.heartbeat.markDeliveryLogHealthy(orgId).catch(() => void 0);
    }).catch((err) => {
      logger.error({ error: String(err), orgId }, 'Failed to write test delivery log');
      this.heartbeat.incrementDeliveryLogFailures(orgId).catch(() => void 0);
    });
  }

  private buildRuleNotificationBody(
    rule: { name: string; conditionConfig?: Record<string, unknown> | null },
    conditionData: unknown,
  ): string {
    const condConfig = rule.conditionConfig;
    if (!condConfig) return `Rule "${rule.name}" triggered.`;

    const check = condConfig.check as string | undefined;
    const operator = condConfig.operator as string | undefined;
    const threshold = condConfig.value ?? 'N/A';
    const repo = condConfig.repo as string | undefined;

    if (check === 'repo.open_prs' && typeof conditionData === 'number' && repo) {
      return `${conditionData} open PRs in ${repo} (threshold: ${operator ?? '>'} ${threshold}). Review at github.com/${repo}/pulls`;
    }

    if (typeof conditionData === 'number') {
      return `Rule "${rule.name}" triggered. Current value: ${conditionData}, threshold: ${operator ?? '>'} ${threshold}`;
    }

    return `Rule "${rule.name}" triggered. Current value: ${JSON.stringify(conditionData)}, threshold: ${operator ?? '>'} ${threshold}`;
  }

  private async handleDataUnavailableWarning(data: DataUnavailableWarningTrigger): Promise<void> {
    const frontendUrl = appConfig.frontendUrl;
    const providerNames = data.affectedProviders.join(' and ');

    const title = data.passed
      ? `Deploy allowed despite ${providerNames} being unreachable`
      : `Deploy blocked — ${providerNames} unreachable`;

    const behaviorExplanation = data.behavior === 'fail_open'
      ? 'allowed through'
      : data.behavior === 'fail_closed'
        ? 'blocked'
        : 'skipped';

    const body = data.passed
      ? `${providerNames} was unreachable during evaluation of policy "${data.policyName}" on ${data.repo}#${data.prNumber} (tried ${data.retryAttempts} times). Because this policy's "If provider data is unavailable" setting is set to "Allow deploy," the deploy was ${behaviorExplanation}. To block deploys when providers are unreachable, edit this policy and change the setting to "Block deploy."`
      : `${providerNames} was unreachable during evaluation of policy "${data.policyName}" on ${data.repo}#${data.prNumber} (tried ${data.retryAttempts} times). The deploy was blocked because this policy's "If provider data is unavailable" setting is "Block deploy." You can retry the evaluation or request an override.`;

    const severity = data.passed ? 'info' : 'warning';
    const isCritical = data.unavailableChecks.length > 2;

    await this.notificationsService.notify({
      orgId: data.orgId,
      category: 'data_availability',
      title,
      body,
      actionUrl: `${frontendUrl}/policies/${data.policyId}`,
      resourceType: 'policy',
      resourceId: data.policyId,
      severity: isCritical ? 'danger' : severity,
      recipients: await this.recipientResolver.resolve(data.orgId, 'data_availability'),
      emailTemplateId: 'system-alert',
      emailSubject: title,
      emailData: {
        policyName: data.policyName,
        providers: providerNames,
        repo: data.repo,
        prNumber: data.prNumber,
        behavior: behaviorExplanation,
        retryAttempts: data.retryAttempts,
        passed: data.passed,
        appUrl: frontendUrl,
      },
      suppressionKey: `data-unavail:${data.orgId}:${data.affectedProviders.sort().join(',')}`,
      suppressionWindowMs: 60 * 60 * 1000,
    });

    logger.info(
      { policyId: data.policyId, orgId: data.orgId, providers: data.affectedProviders },
      'Data unavailable warning notification processed',
    );
  }

  private async handlePartialScan(data: PartialScanTrigger): Promise<void> {
    const frontendUrl = appConfig.frontendUrl;
    await this.notificationsService.notify({
      orgId: data.orgId,
      category: 'pr_health',
      title: 'PR Health scan partially complete',
      body: `PR Health checked ${data.scannedCount} of ${data.totalCount} PRs for ${data.repo} before the connection slowed down. Results are partial — re-scan to get the full picture.`,
      actionUrl: `${frontendUrl}/dashboard/pr-health?repo=${encodeURIComponent(data.repo)}&action=rescan`,
      resourceType: 'pr_health_scan',
      resourceId: data.repo,
      severity: 'warning',
      recipients: await this.recipientResolver.resolve(data.orgId, 'pr_health'),
      suppressionKey: `partial-scan:${data.orgId}:${data.repo}`,
      suppressionWindowMs: 30 * 60 * 1000,
    });

    logger.info({ orgId: data.orgId, repo: data.repo }, 'Partial scan notification processed');
  }
}
