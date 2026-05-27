import 'reflect-metadata';
import { Worker, Queue } from 'bullmq';
import IORedis from 'ioredis';
import { z } from 'zod';
import { logger } from './common/logger';
import { appConfig, validateRequiredConfig } from './common/app-config';
import { QUEUE_NAMES, CRON_PATTERNS, BATCH_SIZES } from './common/queue-config';
import { cacheRegistry } from './common/cache-registry';
import { getDb, rules, executions, integrations, webhookDeliveries, businessHours, organizations, freezeWindows, notifications, orgMembers } from '@tinyops/db';
import { eq, ne, and, isNull, lt, gt, sql, inArray } from 'drizzle-orm';
import { parseIntervalMs, evaluateScheduleGuard, isInRecurringFreezeWindow, RULE_MODES, EXECUTION_STATUS, EXECUTION_MODES, type ScheduleGuard, type BusinessHoursSchedule } from '@tinyops/shared';
import { evaluateCondition, unwrapConditionData } from './worker-conditions';
import { decryptCredentials } from './modules/integrations/credential-encryption';
import { validateEncryptionKey } from './modules/integrations/credential-encryption';
import { GitHubProvider } from './modules/integrations/providers/github.provider';
import { VercelProvider } from './modules/integrations/providers/vercel.provider';
import { SupabaseProvider } from './modules/integrations/providers/supabase.provider';
import { SlackProvider } from './modules/integrations/providers/slack.provider';
import { EmailProvider } from './modules/integrations/providers/email.provider';
import type { BaseProvider } from './modules/integrations/base.provider';

const TriggerConfigSchema = z.object({
  type: z.string(),
  cron: z.string().optional(),
  interval: z.string().optional(),
});

const ConditionConfigSchema = z.object({
  provider: z.string(),
  check: z.string(),
  operator: z.string(),
  value: z.unknown(),
  repo: z.string().optional(),
  channel: z.string().optional(),
}).nullable();

const ActionConfigSchema = z.object({
  provider: z.string(),
  method: z.string(),
  params: z.record(z.unknown()),
  repo: z.string().optional(),
});

const RecurrenceRuleSchema = z.object({
  daysOfWeek: z.array(z.number()),
  startTime: z.string(),
  endTime: z.string(),
});

validateEncryptionKey();

const workerConfigResult = validateRequiredConfig();
if (!workerConfigResult.valid) {
  console.error(`Worker cannot start: missing ${workerConfigResult.missing.join(', ')}`);
  process.exit(1);
}

let workerPressureInterval: NodeJS.Timeout | null = null;
function startWorkerMemoryMonitor(): void {
  const limitBytes = appConfig.containerMemoryLimitMb * 1024 * 1024;
  workerPressureInterval = setInterval(() => {
    const { rss } = process.memoryUsage();
    const ratio = rss / limitBytes;
    if (ratio >= 0.90) {
      logger.warn({ rss, limitBytes, ratio }, 'Worker memory CRITICAL — clearing all caches');
      cacheRegistry.evictAll();
    } else if (ratio >= 0.80) {
      logger.warn({ rss, limitBytes, ratio }, 'Worker memory HIGH — evicting oldest entries');
      cacheRegistry.evictOldestAll();
    }
  }, 30_000);
}

function sanitizeExecutionError(error: unknown): string {
  const raw = String(error);

  if (raw.includes('Integration') && raw.includes('not connected')) return 'Integration is not connected. Check your integrations in Settings.';
  if (raw.includes('Unknown provider')) return 'Rule references a provider that is not available. Edit the rule to fix the condition or action.';
  if (raw.includes('Token requires')) return 'Authentication token lacks required permissions. Reconnect the integration with the correct scopes.';
  if (raw.includes('ENCRYPTION_KEY') || raw.includes('STRIPE_SECRET_KEY')) return 'Server configuration error. Contact support.';
  if (raw.includes('Rate limit') || raw.includes('429')) return 'External API rate limit reached. The rule will retry on the next schedule.';
  if (raw.includes('timed out') || raw.includes('timeout')) return 'This rule took too long to complete. It will run again at its next scheduled time. If this keeps happening, check that your connected services are responding normally.';
  if (raw.includes('Invalid') && (raw.includes('Config') || raw.includes('validation failed'))) return 'Rule configuration is corrupted. Edit and re-save the rule to fix it.';

  logger.warn({ rawError: raw }, 'Unmapped execution error pattern');
  return 'Unexpected error during execution. Contact support if this persists.';
}

const redisUrl = appConfig.redisUrl ?? 'redis://localhost:6379';
const connection = new IORedis(redisUrl, { maxRetriesPerRequest: null });

logger.info({ redisUrl: redisUrl.replace(/\/\/.*@/, '//***@') }, 'Worker starting');

const rulesQueue = new Queue(QUEUE_NAMES.RULES, { connection });
const notificationTriggersQueue = new Queue(QUEUE_NAMES.NOTIFICATION_TRIGGERS, { connection });

const providers = new Map<string, BaseProvider>();
[new GitHubProvider(), new VercelProvider(), new SupabaseProvider(), new SlackProvider(), new EmailProvider()]
  .forEach((p) => providers.set(p.name, p));

async function getCredentials(orgId: string, providerName: string): Promise<Record<string, unknown>> {
  const db = getDb();
  const [integration] = await db.select().from(integrations)
    .where(and(eq(integrations.orgId, orgId), eq(integrations.provider, providerName)))
    .limit(1);
  if (!integration) throw new Error(`Integration ${providerName} not connected`);
  return decryptCredentials(integration.credentials as string);
}


function resolveTemplates(
  params: Record<string, unknown>,
  context: Record<string, unknown>,
): { resolved: Record<string, unknown>; unresolvedVars: string[] } {
  const unresolvedVars: string[] = [];
  const resolved: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(params)) {
    if (typeof val === 'string') {
      resolved[key] = val.replace(/\{\{([^}]+)\}\}/g, (_match, path: string) => {
        const keys = path.trim().split('.');
        let current: unknown = context;
        for (const k of keys) {
          if (current == null || typeof current !== 'object') {
            unresolvedVars.push(path.trim());
            return '[unavailable]';
          }
          current = (current as Record<string, unknown>)[k];
        }
        if (current === undefined) {
          unresolvedVars.push(path.trim());
          return '[unavailable]';
        }
        if (current !== null && typeof current === 'object') {
          return JSON.stringify(current);
        }
        return String(current);
      });
    } else if (typeof val === 'object' && val !== null && !Array.isArray(val)) {
      const nested = resolveTemplates(val as Record<string, unknown>, context);
      resolved[key] = nested.resolved;
      unresolvedVars.push(...nested.unresolvedVars);
    } else {
      resolved[key] = val;
    }
  }
  return { resolved, unresolvedVars };
}

async function registerAllRulesFromDb() {
  const db = getDb();
  const BATCH_SIZE = BATCH_SIZES.RULES_PAGE;
  let lastId: string | null = null;
  let totalRegistered = 0;
  let totalSkipped = 0;

  logger.info('Beginning rule registration from database...');

  while (true) {
    const conditions = [ne(rules.mode, RULE_MODES.DISABLED)];
    if (lastId) conditions.push(gt(rules.id, lastId));

    const batch = await db
      .select()
      .from(rules)
      .where(and(...conditions))
      .orderBy(rules.id)
      .limit(BATCH_SIZE);

    if (batch.length === 0) break;

    for (const rule of batch) {
      const parsed = TriggerConfigSchema.safeParse(rule.triggerConfig);
      if (!parsed.success) {
        logger.error({ ruleId: rule.id, error: parsed.error.message }, 'Invalid triggerConfig in DB — skipping rule registration');
        totalSkipped++;
        continue;
      }
      const triggerConfig = parsed.data;
      const key = `rule_${rule.id}`;

      try {
        if (triggerConfig.type === 'schedule' && triggerConfig.cron) {
          await rulesQueue.add('execute', { ruleId: rule.id }, {
            repeat: { pattern: triggerConfig.cron, key },
            attempts: 3,
            backoff: { type: 'custom' },
          });
        } else if (triggerConfig.type === 'poll' && triggerConfig.interval) {
          await rulesQueue.add('execute', { ruleId: rule.id }, {
            repeat: { every: parseIntervalMs(triggerConfig.interval), key },
            attempts: 3,
            backoff: { type: 'custom' },
          });
        }
        totalRegistered++;
      } catch (e) {
        logger.error({ ruleId: rule.id, error: String(e) }, 'Failed to register rule');
        totalSkipped++;
      }
    }

    lastId = batch[batch.length - 1].id;
    if (batch.length < BATCH_SIZE) break;
  }

  logger.info({ totalRegistered, totalSkipped }, 'Rule registration complete');
}

const ruleWorker = new Worker(
  QUEUE_NAMES.RULES,
  async (job) => {
    const { ruleId, triggerData, idempotencyKey } = job.data;
    logger.info({ ruleId, jobId: job.id }, 'Processing rule execution');

    const db = getDb();
    const [rule] = await db.select().from(rules).where(eq(rules.id, ruleId)).limit(1);
    if (!rule || rule.mode === RULE_MODES.DISABLED) {
      logger.info({ ruleId }, 'Rule not found or disabled, skipping');
      return;
    }

    if (rule.triggerType === 'schedule' || rule.triggerType === 'poll') {
      await db.update(rules).set({ lastScheduledAt: new Date() }).where(eq(rules.id, rule.id));
    }

    const scheduleGuard = rule.scheduleGuard as ScheduleGuard | null;
    if (scheduleGuard) {
      const [bh] = await db.select().from(businessHours).where(eq(businessHours.orgId, rule.orgId)).limit(1);
      const [org] = await db.select({ timezone: organizations.timezone }).from(organizations).where(eq(organizations.id, rule.orgId)).limit(1);
      const schedule = (bh?.isEnabled ? bh.schedule : null) as BusinessHoursSchedule | null;
      const timezone = org?.timezone ?? 'UTC';

      let activeFreezeWindow: { name: string; endsAt: Date } | null = null;
      if (scheduleGuard.excludeFreezeWindows) {
        const now = new Date();
        const activeWindows = await db.select().from(freezeWindows)
          .where(and(eq(freezeWindows.orgId, rule.orgId), eq(freezeWindows.isActive, true)))
          .limit(100);
        for (const w of activeWindows) {
          if (w.isRecurring && w.recurrenceRule) {
            const recParsed = RecurrenceRuleSchema.safeParse(w.recurrenceRule);
            if (!recParsed.success) {
              logger.warn({ freezeWindowId: w.id, error: recParsed.error.message }, 'Invalid recurrenceRule — skipping window');
              continue;
            }
            const recRule = recParsed.data;
            if (isInRecurringFreezeWindow(recRule, timezone, now)) {
              activeFreezeWindow = { name: w.name, endsAt: w.endsAt };
              break;
            }
          } else {
            if (now >= w.startsAt && now < w.endsAt) {
              activeFreezeWindow = { name: w.name, endsAt: w.endsAt };
              break;
            }
          }
        }
      }

      const guardResult = evaluateScheduleGuard(scheduleGuard, schedule, timezone, new Date(), activeFreezeWindow);
      if (!guardResult.allowed) {
        await db.update(rules).set({
          lastRunAt: new Date(),
          lastStatus: EXECUTION_STATUS.SKIPPED,
        }).where(eq(rules.id, rule.id));

        logger.info({ ruleId, reason: guardResult.reason }, 'Schedule guard blocked — no execution created');
        return;
      }
    }

    const [execution] = await db.insert(executions).values({
      orgId: rule.orgId,
      ruleId: rule.id,
      status: EXECUTION_STATUS.RUNNING,
      mode: rule.mode === RULE_MODES.SHADOW ? EXECUTION_MODES.SHADOW : EXECUTION_MODES.LIVE,
      triggerData: triggerData ?? undefined,
      idempotencyKey: idempotencyKey ?? undefined,
    }).returning();

    const startTime = Date.now();

    try {
      const condParsed = ConditionConfigSchema.safeParse(rule.conditionConfig);
      if (!condParsed.success && rule.conditionConfig != null) {
        throw new Error(`Invalid conditionConfig: ${condParsed.error.message}`);
      }
      const conditionConfig = condParsed.success ? condParsed.data : null;

      const actParsed = ActionConfigSchema.safeParse(rule.actionConfig);
      if (!actParsed.success) {
        throw new Error(`Invalid actionConfig: ${actParsed.error.message}`);
      }
      const actionConfig = actParsed.data;

      let conditionData: unknown = triggerData ?? null;
      let conditionPassed = true;

      if (conditionConfig) {
        const isWebhookPayloadCondition =
          rule.triggerType === 'webhook' && (
            conditionConfig.provider === 'webhook_payload' ||
            triggerData != null
          );

        if (!isWebhookPayloadCondition) {
          const provider = providers.get(conditionConfig.provider);
          if (!provider) throw new Error(`Unknown provider: ${conditionConfig.provider}`);
          const creds = await getCredentials(rule.orgId, conditionConfig.provider);
          const condContext: Record<string, unknown> = {};
          if (conditionConfig.repo) condContext.repo = conditionConfig.repo;
          if (conditionConfig.channel) condContext.channel = conditionConfig.channel;
          conditionData = await provider.fetchData(creds, conditionConfig.check, condContext as { repo?: string; channel?: string });
        }
        logger.info({ ruleId, provider: conditionConfig.provider, check: conditionConfig.check, itemCount: Array.isArray(conditionData) ? conditionData.length : 1 }, 'Fetched condition data');

        if (Array.isArray(conditionData)) {
          const matchingItems = conditionData.filter((item) => evaluateCondition(conditionConfig as { check: string; operator: string; value: unknown }, item).passed);
          logger.info({ ruleId, total: conditionData.length, matching: matchingItems.length }, 'Multi-PR evaluation');

          if (matchingItems.length === 0) {
            await db.update(executions).set({
              status: EXECUTION_STATUS.SKIPPED,
              conditionResult: false,
              conditionData: { total: conditionData.length, matching: 0 },
              completedAt: new Date(),
              durationMs: Date.now() - startTime,
            }).where(and(eq(executions.id, execution.id), isNull(executions.completedAt)));
            const skipUpdates: Record<string, unknown> = { lastRunAt: new Date(), lastStatus: EXECUTION_STATUS.SKIPPED, runCount: sql`run_count + 1` };
            if (rule.mode === RULE_MODES.SHADOW) skipUpdates.shadowEvaluationCount = sql`shadow_evaluation_count + 1`;
            await db.update(rules).set(skipUpdates).where(eq(rules.id, rule.id));
            return;
          }

          if (rule.mode === RULE_MODES.SHADOW) {
            await db.update(executions).set({
              status: EXECUTION_STATUS.SUCCESS,
              conditionResult: true,
              conditionData: { total: conditionData.length, matching: matchingItems.length, items: matchingItems.slice(0, 10) },
              actionResult: { shadow: true, wouldExecute: { provider: actionConfig.provider, method: actionConfig.method, count: matchingItems.length } },
              completedAt: new Date(),
              durationMs: Date.now() - startTime,
            }).where(and(eq(executions.id, execution.id), isNull(executions.completedAt)));
            await db.update(rules).set({ lastRunAt: new Date(), lastStatus: EXECUTION_STATUS.SUCCESS, runCount: sql`run_count + 1`, shadowSuccessCount: sql`shadow_success_count + 1`, shadowEvaluationCount: sql`shadow_evaluation_count + 1` }).where(eq(rules.id, rule.id));
            return;
          }

          const actionProvider = providers.get(actionConfig.provider);
          if (!actionProvider) throw new Error(`Unknown provider: ${actionConfig.provider}`);
          const actionCreds = await getCredentials(rule.orgId, actionConfig.provider);
          const actionRepo = (actionConfig as Record<string, unknown>).repo as string | undefined;
          const actionResults: Array<{ pr: number; success: boolean }> = [];

          for (const item of matchingItems) {
            const { result: itemResult, meta: itemMeta } = unwrapConditionData(item);
            const templateContext = {
              condition: { result: itemResult, ...(itemMeta?.pr && { pr: itemMeta.pr }) },
              trigger: { data: triggerData ?? {} },
              rule: { name: rule.name },
              now: new Date().toISOString(),
            };
            const { resolved: resolvedParams } = resolveTemplates(actionConfig.params, templateContext);
            if (itemMeta?.pr?.number) {
              resolvedParams.pr_number = itemMeta.pr.number;
            }
            const result = await actionProvider.executeAction(actionCreds, actionConfig.method, resolvedParams, actionRepo ? { repo: actionRepo } : undefined);
            actionResults.push({ pr: itemMeta?.pr?.number ?? 0, success: (result as { success?: boolean }).success ?? false });
          }

          logger.info({ ruleId, executionId: execution.id, actionResults }, 'Multi-PR actions executed');
          await db.update(executions).set({
            status: EXECUTION_STATUS.SUCCESS,
            conditionResult: true,
            conditionData: { total: conditionData.length, matching: matchingItems.length },
            actionResult: { multiPr: true, results: actionResults },
            completedAt: new Date(),
            durationMs: Date.now() - startTime,
          }).where(and(eq(executions.id, execution.id), isNull(executions.completedAt)));
          await db.update(rules).set({ lastRunAt: new Date(), lastStatus: EXECUTION_STATUS.SUCCESS, runCount: sql`run_count + 1` }).where(eq(rules.id, rule.id));
          return;
        }

        const result = evaluateCondition(conditionConfig as { check: string; operator: string; value: unknown }, conditionData);
        conditionPassed = result.passed;
        logger.info({ ruleId, passed: result.passed, actualValue: result.actualValue }, 'Condition evaluated');

        if (result.typeMismatch) {
          logger.warn({ ruleId, typeMismatch: result.typeMismatch }, 'Condition type mismatch — rule cannot evaluate correctly');
        }

        if (!conditionPassed) {
          await db.update(executions).set({
            status: EXECUTION_STATUS.SKIPPED,
            conditionResult: false,
            conditionData: result.typeMismatch
              ? { value: conditionData, typeMismatch: result.typeMismatch }
              : conditionData,
            completedAt: new Date(),
            durationMs: Date.now() - startTime,
          }).where(and(eq(executions.id, execution.id), isNull(executions.completedAt)));

          const skipUpdates: Record<string, unknown> = {
            lastRunAt: new Date(),
            lastStatus: EXECUTION_STATUS.SKIPPED,
            runCount: sql`run_count + 1`,
          };
          if (rule.mode === RULE_MODES.SHADOW) {
            skipUpdates.shadowEvaluationCount = sql`shadow_evaluation_count + 1`;
          }
          await db.update(rules).set(skipUpdates).where(eq(rules.id, rule.id));

          logger.info({ ruleId, executionId: execution.id }, 'Condition failed — execution skipped');
          return;
        }
      }

      if (rule.mode === RULE_MODES.SHADOW) {
        const actionCfg = actParsed.data;

        await db.update(executions).set({
          status: EXECUTION_STATUS.SUCCESS,
          conditionResult: conditionPassed,
          conditionData: conditionData,
          actionResult: {
            shadow: true,
            wouldExecute: { provider: actionCfg.provider, method: actionCfg.method },
          },
          completedAt: new Date(),
          durationMs: Date.now() - startTime,
        }).where(and(eq(executions.id, execution.id), isNull(executions.completedAt)));

        await db.update(rules).set({
          lastRunAt: new Date(),
          lastStatus: EXECUTION_STATUS.SUCCESS,
          runCount: sql`run_count + 1`,
          shadowSuccessCount: sql`shadow_success_count + 1`,
          shadowEvaluationCount: sql`shadow_evaluation_count + 1`,
        }).where(eq(rules.id, rule.id));

        logger.info({ ruleId, executionId: execution.id }, 'Shadow execution — action skipped');
        return;
      }

      const { result: conditionResult, meta: conditionMeta } = unwrapConditionData(conditionData);
      const templateContext = {
        condition: { result: conditionResult, ...(conditionMeta?.pr && { pr: conditionMeta.pr }) },
        trigger: { data: triggerData ?? {} },
        rule: { name: rule.name },
        now: new Date().toISOString(),
      };
      const { resolved: resolvedParams, unresolvedVars } = resolveTemplates(actionConfig.params, templateContext);
      if (unresolvedVars.length > 0) {
        logger.warn({ ruleId, unresolvedVars }, 'Template variables could not be resolved — replaced with [unavailable]');
      }
      logger.info({ ruleId, provider: actionConfig.provider, method: actionConfig.method, params: resolvedParams }, 'Executing action');

      const actionProvider = providers.get(actionConfig.provider);
      if (!actionProvider) throw new Error(`Unknown provider: ${actionConfig.provider}`);
      const actionCreds = await getCredentials(rule.orgId, actionConfig.provider);
      const actionRepo = (actionConfig as Record<string, unknown>).repo as string | undefined;
      const actionResult = await actionProvider.executeAction(actionCreds, actionConfig.method, resolvedParams, actionRepo ? { repo: actionRepo } : undefined);
      logger.info({ ruleId, executionId: execution.id, actionResult }, 'Action executed');

      const actionResultToStore = unresolvedVars.length > 0
        ? { ...(typeof actionResult === 'object' && actionResult != null ? actionResult : { result: actionResult }), _unresolvedVars: unresolvedVars }
        : actionResult;

      await db.update(executions).set({
        status: EXECUTION_STATUS.SUCCESS,
        conditionResult: conditionPassed,
        conditionData: conditionData,
        actionResult: actionResultToStore,
        completedAt: new Date(),
        durationMs: Date.now() - startTime,
      }).where(and(eq(executions.id, execution.id), isNull(executions.completedAt)));

      if (rule.lastStatus === EXECUTION_STATUS.TIMEOUT || rule.lastStatus === EXECUTION_STATUS.FAILURE) {
        notificationTriggersQueue.add('rule-recovered', {
          type: 'rule_recovered',
          orgId: rule.orgId,
          ruleId: rule.id,
          ruleName: rule.name,
          previousStatus: rule.lastStatus,
        }, { attempts: 1, removeOnComplete: { count: 10 }, removeOnFail: { count: 10 } })
          .catch((err) => logger.error({ err, ruleId }, 'Failed to queue recovery notification'));
      }

      await db.update(rules).set({
        lastRunAt: new Date(),
        lastStatus: EXECUTION_STATUS.SUCCESS,
        runCount: sql`run_count + 1`,
      }).where(eq(rules.id, rule.id));

      logger.info({ ruleId, executionId: execution.id, durationMs: Date.now() - startTime }, 'Rule execution completed successfully');
    } catch (error) {
      await db.update(executions).set({
        status: EXECUTION_STATUS.FAILURE,
        error: sanitizeExecutionError(error),
        completedAt: new Date(),
        durationMs: Date.now() - startTime,
      }).where(and(eq(executions.id, execution.id), isNull(executions.completedAt)));

      await db.update(rules).set({
        lastRunAt: new Date(),
        lastStatus: EXECUTION_STATUS.FAILURE,
        runCount: sql`run_count + 1`,
      }).where(eq(rules.id, rule.id));

      logger.error({ ruleId, error: String(error) }, 'Rule execution failed');
    }
  },
  {
    connection,
    concurrency: 10,
    settings: {
      backoffStrategy: (attemptsMade: number) => Math.min(1000 * 2 ** attemptsMade, 30_000),
    },
  },
);

ruleWorker.on('failed', (job, err) => {
  const attempt = job?.attemptsMade ?? 0;
  const maxAttempts = job?.opts?.attempts ?? 1;
  if (attempt >= maxAttempts) {
    logger.error({ jobId: job?.id, error: err.message, attempt, maxAttempts }, 'Rule job permanently failed after all retries');
  } else {
    logger.warn({ jobId: job?.id, error: err.message, attempt, maxAttempts }, 'Rule job failed, will retry');
  }
});

ruleWorker.on('ready', () => {
  logger.info('Rule executor worker ready');
});

async function cleanupStaleExecutions(): Promise<void> {
  const db = getDb();
  const threshold = new Date(Date.now() - 5 * 60 * 1000);

  const staleIds = await db
    .select({ id: executions.id })
    .from(executions)
    .where(and(
      eq(executions.status, EXECUTION_STATUS.RUNNING),
      lt(executions.startedAt, threshold),
      isNull(executions.completedAt),
    ))
    .limit(100);

  if (staleIds.length > 0) {
    const affected = await db.update(executions).set({
      status: EXECUTION_STATUS.TIMEOUT,
      completedAt: new Date(),
      error: 'This rule took too long to complete. The external service may have been slow or unresponsive.',
    }).where(inArray(executions.id, staleIds.map(r => r.id)))
      .returning({ id: executions.id, orgId: executions.orgId, ruleId: executions.ruleId });

    logger.info({ count: affected.length }, 'Marked stale executions as timeout');

    const ruleIds = [...new Set(affected.map(e => e.ruleId))];
    const ruleRows = await db.select({ id: rules.id, name: rules.name })
      .from(rules).where(inArray(rules.id, ruleIds));
    const ruleNameMap = new Map(ruleRows.map(r => [r.id, r.name]));

    const byOrgRule = new Map<string, { orgId: string; ruleId: string; ruleName: string; count: number }>();
    for (const exec of affected) {
      const key = `${exec.orgId}:${exec.ruleId}`;
      const existing = byOrgRule.get(key);
      if (existing) { existing.count++; }
      else { byOrgRule.set(key, { orgId: exec.orgId, ruleId: exec.ruleId, ruleName: ruleNameMap.get(exec.ruleId) ?? 'Unknown rule', count: 1 }); }
    }

    for (const [, { orgId, ruleId, ruleName, count }] of byOrgRule) {
      notificationTriggersQueue.add('execution-timeout', {
        type: 'execution_timeout',
        orgId,
        ruleId,
        ruleName,
        timeoutCount: count,
      }, { attempts: 3, removeOnComplete: { count: 50 }, removeOnFail: { count: 10 } })
        .catch(async (err) => {
          logger.error({ err, ruleId, orgId }, 'Failed to queue timeout notification — sending direct fallback');
          try {
            const members = await db.select({ userId: orgMembers.userId, role: orgMembers.role })
              .from(orgMembers)
              .where(and(eq(orgMembers.orgId, orgId), inArray(orgMembers.role, ['owner', 'admin'])))
              .limit(10);

            if (members.length > 0) {
              await db.insert(notifications).values(
                members.map((member) => ({
                  userId: member.userId,
                  orgId,
                  category: 'rule_alerts' as const,
                  title: count >= 3 ? `Rule "${ruleName}" keeps timing out` : `Rule "${ruleName}" timed out`,
                  body: count >= 3
                    ? `This rule has timed out ${count} times recently. Your connected service may be slow or unresponsive. Check your integrations.`
                    : `This rule didn't complete in time. It usually resolves on its own and will run again at its next scheduled time.`,
                  actionUrl: `/rules/${ruleId}?tab=activity`,
                  resourceType: 'rule' as const,
                  resourceId: ruleId,
                  severity: (count >= 3 ? 'danger' : 'warning') as 'danger' | 'warning',
                })),
              );
            }
          } catch (fallbackErr) {
            logger.error({ fallbackErr, orgId, ruleId }, 'Direct notification fallback also failed');
          }
        });
    }
  }
}

async function purgeExpiredWebhookDeliveries(): Promise<number> {
  const db = getDb();
  const retentionThreshold = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const PURGE_BATCH_SIZE = 5000;
  const MAX_ITERATIONS = 50;

  async function purgeBatch(iterationsLeft: number, totalPurged: number): Promise<number> {
    if (iterationsLeft <= 0) return totalPurged;

    const batch = await db
      .select({ id: webhookDeliveries.id })
      .from(webhookDeliveries)
      .where(lt(webhookDeliveries.receivedAt, retentionThreshold))
      .limit(PURGE_BATCH_SIZE);

    if (batch.length === 0) return totalPurged;

    await db.delete(webhookDeliveries).where(
      inArray(webhookDeliveries.id, batch.map((r) => r.id)),
    );

    if (batch.length < PURGE_BATCH_SIZE) return totalPurged + batch.length;
    return purgeBatch(iterationsLeft - 1, totalPurged + batch.length);
  }

  return purgeBatch(MAX_ITERATIONS, 0);
}

const cleanupWorker = new Worker(
  QUEUE_NAMES.CLEANUP,
  async () => {
    await cleanupStaleExecutions();

    const totalPurged = await purgeExpiredWebhookDeliveries();
    if (totalPurged > 0) logger.info({ purged: totalPurged }, 'Purged old webhook deliveries');
  },
  { connection },
);

const cleanupQueue = new Queue(QUEUE_NAMES.CLEANUP, { connection });
cleanupQueue.add('stale-check', {}, { repeat: { every: CRON_PATTERNS.CLEANUP_INTERVAL_MS } })
  .catch((error) => logger.error({ error: String(error) }, 'Failed to register stale-check cleanup job'));

import { createAvatarCleanup } from './workers/avatar-cleanup.worker';

// PR Health digest and payment failure email workers migrated to NestJS processors
// in apps/api/src/modules/notifications/ (digest.processor.ts, payment-failure.processor.ts)

let avatarCleanupHandle: { worker: { close: () => Promise<void> } } | null | undefined;
createAvatarCleanup(connection)
  .then((handle) => { avatarCleanupHandle = handle; if (handle) logger.info('Avatar cleanup worker started'); })
  .catch((e) => logger.error({ error: String(e) }, 'Failed to start avatar cleanup worker'));

cleanupStaleExecutions()
  .then(() => logger.info('Stale execution cleanup completed on boot'))
  .catch((e) => logger.error({ error: String(e) }, 'Boot-time stale execution cleanup failed'));

registerAllRulesFromDb()
  .then(() => logger.info('All rules registered — worker fully operational'))
  .catch((e) => logger.error({ error: String(e) }, 'Failed to register rules from DB'));

startWorkerMemoryMonitor();
logger.info('Workers started — listening for jobs on "rules" and "cleanup" queues');

const HEARTBEAT_INTERVAL_MS = 30_000;
const HEARTBEAT_KEY = 'processor:heartbeat:rules-worker';
const HEARTBEAT_TTL_MS = 120_000;

async function writeHeartbeat() {
  try {
    await connection.set(HEARTBEAT_KEY, Date.now().toString(), 'PX', HEARTBEAT_TTL_MS);
  } catch (err) {
    logger.error({ err: String(err) }, 'Worker heartbeat write failed');
  }
}

void writeHeartbeat();
const heartbeatInterval = setInterval(() => void writeHeartbeat(), HEARTBEAT_INTERVAL_MS);
heartbeatInterval.unref();

const SHUTDOWN_DEADLINE_MS = 8_000;

process.on('SIGTERM', async () => {
  logger.info('SIGTERM received, shutting down workers');

  const forceExit = setTimeout(() => {
    logger.error('Graceful shutdown timed out after 8s, forcing exit');
    process.exit(1);
  }, SHUTDOWN_DEADLINE_MS);
  forceExit.unref();

  clearInterval(heartbeatInterval);
  if (workerPressureInterval) clearInterval(workerPressureInterval);
  await ruleWorker.close();
  await cleanupWorker.close();
  await avatarCleanupHandle?.worker.close();
  await connection.quit();
  clearTimeout(forceExit);
  logger.info('Redis connection closed, exiting gracefully');
  process.exit(0);
});
