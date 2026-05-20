import { Injectable, HttpStatus, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { AppException } from '../../common/app-exception';
import { getDb, rules, organizations } from '@tinyops/db';
import { eq, and, sql, ne, inArray, not, lt } from 'drizzle-orm';
import { randomBytes } from 'crypto';
import { PLAN_LIMITS, RULE_MODES, type PlanType, type RuleMode, type RuleInput } from '@tinyops/shared';
import { RuleParserService } from './rule-parser.service';
import { RuleValidatorService } from './rule-validator.service';
import { SchedulerService } from '../scheduler/scheduler.service';
import { logger } from '../../common/logger';
import { QUEUE_NAMES } from '../../common/queue-config';
import { parallelBatch } from '../../common/utils/parallel-batch';
import { appConfig } from '../../common/app-config';

@Injectable()
export class RulesService implements OnModuleInit, OnModuleDestroy {
  private auditTimer?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly parser: RuleParserService,
    private readonly validator: RuleValidatorService,
    private readonly scheduler: SchedulerService,
    @InjectQueue(QUEUE_NAMES.SCHEDULER_RETRIES) private readonly retryQueue: Queue,
  ) {}

  async onModuleInit(): Promise<void> {
    this.auditTimer = setTimeout(() => this.auditBrokenRules().catch((err) =>
      logger.error({ err }, 'Broken rules audit failed')
    ), 10_000);
  }

  onModuleDestroy(): void {
    if (this.auditTimer) clearTimeout(this.auditTimer);
  }

  async auditBrokenRules(): Promise<void> {
    const db = getDb();

    const brokenRules = await db
      .select()
      .from(rules)
      .where(
        and(
          ne(rules.mode, RULE_MODES.DISABLED),
          eq(rules.schedulerStatus, 'registration_failed'),
        ),
      )
      .limit(100);

    const stuckPending = await db
      .select()
      .from(rules)
      .where(
        and(
          ne(rules.mode, RULE_MODES.DISABLED),
          ne(rules.triggerType, 'webhook'),
          eq(rules.schedulerStatus, 'pending_registration'),
          lt(rules.updatedAt, new Date(Date.now() - 5 * 60 * 1000)),
        ),
      )
      .limit(50);

    const staleRegistered = await db
      .select()
      .from(rules)
      .where(
        and(
          ne(rules.mode, RULE_MODES.DISABLED),
          ne(rules.triggerType, 'webhook'),
          eq(rules.schedulerStatus, 'registered'),
          lt(rules.lastRunAt, new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)),
        ),
      )
      .limit(50);

    const allBroken = [...brokenRules, ...stuckPending, ...staleRegistered];
    if (allBroken.length === 0) return;

    logger.info(
      { brokenCount: brokenRules.length, stuckPendingCount: stuckPending.length, staleCount: staleRegistered.length },
      'Broken rules audit complete',
    );

    const auditResult = await parallelBatch({
      items: allBroken,
      concurrency: appConfig.concurrency.rulesAudit,
      deadlineMs: appConfig.deadlines.rulesAuditMs,
      label: 'auditBrokenRules',
      operation: async (rule) => {
        await this.scheduler.registerRule({
          id: rule.id,
          trigger: rule.triggerConfig as { type: 'schedule' | 'webhook' | 'poll'; cron?: string; interval?: string },
        });
        await db.update(rules).set({
          schedulerStatus: 'registered',
          schedulerLastVerifiedAt: new Date(),
        }).where(eq(rules.id, rule.id));
        return rule.id;
      },
    });

    if (auditResult.failed.length > 0) {
      const failedIds = auditResult.failed.map(({ item }) => (item as { id: string }).id);
      await db.update(rules)
        .set({ schedulerStatus: 'registration_failed' })
        .where(inArray(rules.id, failedIds));

      for (const { item, error } of auditResult.failed) {
        const rule = item as { id: string };
        logger.error({ error, ruleId: rule.id }, 'Audit: re-registration failed');
      }
    }

    if (auditResult.abortedByDeadline > 0) {
      logger.warn(
        { aborted: auditResult.abortedByDeadline, registered: auditResult.completed.length },
        'Audit: hit deadline, remaining rules deferred to next audit cycle',
      );
    }
  }

  async create(orgId: string, yamlSource: string, orgPlan: PlanType, userId?: string, callerRole?: string) {
    const parsed = this.parser.parseOne(yamlSource);
    this.validator.validate(parsed, orgPlan);
    await this.enforceRuleLimit(orgId, orgPlan);

    const db = getDb();
    const webhookSecret =
      parsed.trigger.type === 'webhook' ? randomBytes(32).toString('hex') : null;

    const [rule] = await db
      .insert(rules)
      .values({
        orgId,
        name: parsed.name,
        description: parsed.description,
        yamlSource,
        parsedRule: parsed,
        triggerType: parsed.trigger.type,
        triggerConfig: parsed.trigger,
        conditionConfig: parsed.condition ?? null,
        actionConfig: parsed.action,
        scheduleGuard: parsed.schedule_guard ? {
          duringBusinessHours: parsed.schedule_guard.during_business_hours,
          excludeFreezeWindows: parsed.schedule_guard.exclude_freeze_windows,
          daysOfWeek: parsed.schedule_guard.days_of_week,
        } : null,
        webhookSecret,
        createdBy: userId ?? null,
        ...(callerRole === 'member' ? { mode: RULE_MODES.SHADOW, enabled: true } : {}),
      })
      .returning();

    let schedulerFailed = false;
    try {
      await this.scheduler.registerRule({
        id: rule.id,
        trigger: parsed.trigger,
      });
    } catch (error) {
      schedulerFailed = true;
      logger.error({ error: String(error), ruleId: rule.id }, 'Failed to register rule with scheduler');
      await this.updateSchedulerStatus(rule.id, 'registration_failed');
      await this.scheduleRetryRegistration(rule.id, rule.orgId, parsed.trigger, rule.name);
    }

    const warnings: Array<{ code: string; message: string }> = [];
    if (schedulerFailed) {
      warnings.push({
        code: 'SCHEDULER_DEGRADED',
        message: 'Rule saved but scheduling is temporarily unavailable. It will activate automatically when scheduling recovers.',
      });
    }

    return { ...rule, warnings };
  }


  async update(id: string, orgId: string, yamlSource: string, orgPlan: PlanType, userId?: string) {
    const existing = await this.findByIdAndOrg(id, orgId);
    if (!existing) throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });

    const parsed = this.parser.parseOne(yamlSource);
    this.validator.validate(parsed, orgPlan);

    const oldTrigger = existing.triggerConfig as { type: string; cron?: string; interval?: string };

    const db = getDb();
    const [updated] = await db
      .update(rules)
      .set({
        name: parsed.name,
        description: parsed.description,
        yamlSource,
        parsedRule: parsed,
        triggerType: parsed.trigger.type,
        triggerConfig: parsed.trigger,
        conditionConfig: parsed.condition ?? null,
        actionConfig: parsed.action,
        scheduleGuard: parsed.schedule_guard ? {
          duringBusinessHours: parsed.schedule_guard.during_business_hours,
          excludeFreezeWindows: parsed.schedule_guard.exclude_freeze_windows,
          daysOfWeek: parsed.schedule_guard.days_of_week,
        } : null,
        updatedBy: userId ?? null,
        updatedAt: new Date(),
      })
      .where(and(eq(rules.id, id), eq(rules.orgId, orgId)))
      .returning();

    let schedulerFailed = false;
    if (existing.mode !== RULE_MODES.DISABLED) {
      try {
        await this.scheduler.registerRule(
          { id: updated.id, trigger: parsed.trigger },
          {
            id: existing.id,
            trigger: oldTrigger as { type: 'schedule' | 'webhook' | 'poll'; cron?: string; interval?: string },
          },
        );
      } catch (error) {
        schedulerFailed = true;
        logger.error({ error: String(error), ruleId: updated.id }, 'Failed to update scheduler registration');
        await this.updateSchedulerStatus(updated.id, 'registration_failed');
        await this.scheduleRetryRegistration(updated.id, orgId, parsed.trigger, updated.name);
      }
    }

    if (schedulerFailed) {
      updated.schedulerStatus = 'registration_failed';
    }

    const warnings: Array<{ code: string; message: string }> = [];
    if (schedulerFailed) {
      warnings.push({
        code: 'SCHEDULER_DEGRADED',
        message: 'Rule saved but scheduling is temporarily paused. We will retry automatically.',
      });
    }

    return { ...updated, warnings };
  }

  async findByIdAndOrg(id: string, orgId: string) {
    const db = getDb();
    const [rule] = await db
      .select()
      .from(rules)
      .where(and(eq(rules.id, id), eq(rules.orgId, orgId)))
      .limit(1);
    return rule ?? null;
  }

  async findById(id: string) {
    const db = getDb();
    const [rule] = await db.select().from(rules).where(eq(rules.id, id)).limit(1);
    return rule ?? null;
  }

  async findByOrg(orgId: string, page = 1, pageSize = 20, filters?: { mode?: string; triggerType?: string }) {
    const db = getDb();
    const offset = (page - 1) * pageSize;
    const conditions = [eq(rules.orgId, orgId)];
    if (filters?.mode) conditions.push(eq(rules.mode, filters.mode));
    if (filters?.triggerType) conditions.push(eq(rules.triggerType, filters.triggerType));
    const whereClause = and(...conditions)!;

    const data = await db
      .select()
      .from(rules)
      .where(whereClause)
      .limit(pageSize)
      .offset(offset);

    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(rules)
      .where(whereClause);

    return { data, total: count, page, pageSize, totalPages: Math.ceil(count / pageSize) };
  }

  async delete(id: string, orgId: string) {
    const existing = await this.findByIdAndOrg(id, orgId);
    if (!existing) throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });

    try {
      await this.scheduler.removeRuleJob({
        id: existing.id,
        trigger: existing.triggerConfig as { type: 'schedule' | 'webhook' | 'poll'; cron?: string; interval?: string },
      });
    } catch {
      // Best-effort cleanup — orphaned job will be harmless since rule is deleted
    }

    const db = getDb();
    await db.delete(rules).where(and(eq(rules.id, id), eq(rules.orgId, orgId)));
    return existing;
  }

  async toggle(id: string, orgId: string) {
    const existing = await this.findByIdAndOrg(id, orgId);
    if (!existing) throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    const newMode: RuleMode = existing.mode === RULE_MODES.DISABLED ? RULE_MODES.LIVE : RULE_MODES.DISABLED;
    return this.setMode(id, orgId, newMode);
  }

  async setMode(id: string, orgId: string, mode: RuleMode) {
    const existing = await this.findByIdAndOrg(id, orgId);
    if (!existing) throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });

    const db = getDb();
    const updates: Record<string, unknown> = {
      mode,
      enabled: mode !== RULE_MODES.DISABLED,
      updatedAt: new Date(),
    };

    if (mode === RULE_MODES.SHADOW) {
      updates.shadowSuccessCount = 0;
      updates.shadowEvaluationCount = 0;
    }

    const [updated] = await db
      .update(rules)
      .set(updates)
      .where(and(eq(rules.id, id), eq(rules.orgId, orgId)))
      .returning();

    let schedulerFailed = false;
    try {
      if (mode === RULE_MODES.DISABLED) {
        await this.scheduler.removeRuleJob({
          id: updated.id,
          trigger: updated.triggerConfig as { type: 'schedule' | 'webhook' | 'poll'; cron?: string; interval?: string },
        });
      } else {
        await this.scheduler.registerRule({
          id: updated.id,
          trigger: updated.triggerConfig as { type: 'schedule' | 'webhook' | 'poll'; cron?: string; interval?: string },
        });
        const db2 = getDb();
        await db2.update(rules).set({
          schedulerStatus: 'registered',
          schedulerLastVerifiedAt: new Date(),
        }).where(eq(rules.id, updated.id));
      }
    } catch (error) {
      if (mode !== RULE_MODES.DISABLED) {
        schedulerFailed = true;
        logger.error({ error: String(error), ruleId: updated.id }, 'Failed to register rule with scheduler on mode change');
        await this.updateSchedulerStatus(updated.id, 'registration_failed');
        await this.scheduleRetryRegistration(updated.id, orgId, updated.triggerConfig as { type: 'schedule' | 'webhook' | 'poll'; cron?: string; interval?: string }, updated.name);
      }
    }

    if (schedulerFailed) {
      updated.schedulerStatus = 'registration_failed';
    }

    const warnings: Array<{ code: string; message: string }> = [];
    if (schedulerFailed) {
      warnings.push({
        code: 'SCHEDULER_DEGRADED',
        message: 'Rule saved but scheduling is temporarily paused. We will retry automatically.',
      });
    }

    return { ...updated, warnings };
  }

  async getHealthCounts(orgId: string): Promise<{ failing: number; disabled: number; total: number }> {
    const db = getDb();
    const rows = await db
      .select({
        mode: rules.mode,
        lastStatus: rules.lastStatus,
        count: sql<number>`count(*)::int`,
      })
      .from(rules)
      .where(eq(rules.orgId, orgId))
      .groupBy(rules.mode, rules.lastStatus);

    let failing = 0;
    let disabled = 0;
    let total = 0;

    for (const row of rows) {
      total += row.count;
      if (row.mode === RULE_MODES.DISABLED) disabled += row.count;
      if (row.lastStatus === 'failure' && row.mode !== RULE_MODES.DISABLED) failing += row.count;
    }

    return { failing, disabled, total };
  }

  async countByOrg(orgId: string): Promise<number> {
    const db = getDb();
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(rules)
      .where(eq(rules.orgId, orgId));
    return count;
  }

  async updateRateLimit(id: string, orgId: string, webhookRateLimit: number | null) {
    const db = getDb();
    await db
      .update(rules)
      .set({ webhookRateLimit })
      .where(and(eq(rules.id, id), eq(rules.orgId, orgId)));
  }

  async rotateWebhookSecret(id: string, orgId: string) {
    const existing = await this.findByIdAndOrg(id, orgId);
    if (!existing) throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    if (!existing.webhookSecret) throw new AppException({ code: 'VALIDATION_FAILED', message: 'Rule is not a webhook rule', status: HttpStatus.BAD_REQUEST });

    const newSecret = randomBytes(32).toString('hex');
    const db = getDb();

    const [updated] = await db
      .update(rules)
      .set({
        webhookSecret: newSecret,
        previousWebhookSecret: existing.webhookSecret,
        previousSecretExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        updatedAt: new Date(),
      })
      .where(and(eq(rules.id, id), eq(rules.orgId, orgId)))
      .returning();

    return {
      newSecret: updated.webhookSecret,
      oldSecretExpiresAt: updated.previousSecretExpiresAt,
    };
  }

  async setHmacSecret(id: string, orgId: string, enabled: boolean) {
    const existing = await this.findByIdAndOrg(id, orgId);
    if (!existing) throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });

    const hmacSecret = enabled ? randomBytes(32).toString('hex') : null;
    const db = getDb();

    const [updated] = await db
      .update(rules)
      .set({ hmacSecret, updatedAt: new Date() })
      .where(and(eq(rules.id, id), eq(rules.orgId, orgId)))
      .returning();

    return { hmacSecret: updated.hmacSecret };
  }

  async activatePack(orgId: string, packId: string, rulesYaml: string[], orgPlan: PlanType) {
    const db = getDb();
    const existing = await db
      .select({ id: rules.id })
      .from(rules)
      .where(and(eq(rules.orgId, orgId), eq(rules.packId, packId)))
      .limit(200);

    if (existing.length > 0) {
      throw new AppException({ code: 'CONFLICT', message: 'Pack already activated', status: HttpStatus.CONFLICT });
    }

    const limit = PLAN_LIMITS[orgPlan].maxRules;
    if (limit !== -1) {
      const currentCount = await this.countByOrg(orgId);
      if (currentCount + rulesYaml.length > limit) {
        throw new AppException({
          code: 'PLAN_LIMIT_EXCEEDED',
          message: `Not enough rule slots for this pack. You have ${limit - currentCount} remaining, pack needs ${rulesYaml.length}.`,
          status: HttpStatus.FORBIDDEN,
          details: { resource: 'rules' },
        });
      }
    }

    const parsedRules: Array<{ yaml: string; parsed: RuleInput }> = [];
    for (const yaml of rulesYaml) {
      const parsed = this.parser.parseOne(yaml);
      this.validator.validate(parsed, orgPlan);
      parsedRules.push({ yaml, parsed });
    }

    const existingNames = await db
      .select({ name: rules.name })
      .from(rules)
      .where(
        and(
          eq(rules.orgId, orgId),
          inArray(rules.name, parsedRules.map((r) => r.parsed.name)),
        ),
      );
    if (existingNames.length > 0) {
      throw new AppException({
        code: 'CONFLICT',
        message: `Cannot activate pack: rules named ${existingNames.map((r) => `'${r.name}'`).join(', ')} already exist. Remove or rename them first.`,
        status: HttpStatus.CONFLICT,
        recoverable: true,
      });
    }

    const insertValues = this.buildRuleInsertValues(orgId, parsedRules, { packId });

    let created: typeof rules.$inferSelect[];
    try {
      created = await db.insert(rules).values(insertValues).returning();
    } catch (err) {
      logger.error({ err, orgId, packId }, 'Bulk rule insert failed');
      const isConflict = String(err).includes('unique constraint') || String(err).includes('duplicate key');
      throw new AppException({
        code: isConflict ? 'CONFLICT' : 'INTERNAL_ERROR',
        message: isConflict
          ? 'A rule name conflict occurred during creation (concurrent modification). No rules were modified. Please retry.'
          : 'Failed to create rules. No rules were modified. Please retry.',
        status: isConflict ? HttpStatus.CONFLICT : HttpStatus.INTERNAL_SERVER_ERROR,
        recoverable: true,
      });
    }

    const registrableRules = created
      .map((rule, i) => ({ rule, parsed: parsedRules[i].parsed }))
      .filter(({ parsed }) => parsed.trigger.type !== 'webhook');

    const activationResult = await parallelBatch({
      items: registrableRules,
      concurrency: appConfig.concurrency.rulesAudit,
      deadlineMs: appConfig.deadlines.packActivationMs,
      label: 'activatePack',
      operation: async ({ rule, parsed }) => {
        await this.scheduler.registerRule({ id: rule.id, trigger: parsed.trigger });
        return rule.id;
      },
    });

    if (activationResult.failed.length > 0) {
      const failedItems = activationResult.failed.map(({ item }) => item as { rule: { id: string; name: string }; parsed: { trigger: { type: string; cron?: string; interval?: string } } });
      const failedIds = failedItems.map(({ rule }) => rule.id);

      await db.update(rules)
        .set({ schedulerStatus: 'registration_failed' })
        .where(inArray(rules.id, failedIds));

      await parallelBatch({
        items: failedItems,
        concurrency: appConfig.concurrency.rulesAudit,
        deadlineMs: appConfig.deadlines.packActivationMs,
        label: 'activatePack:retryScheduling',
        operation: async ({ rule, parsed }) => {
          logger.error({ ruleId: rule.id }, 'Failed to register pack rule with scheduler');
          await this.scheduleRetryRegistration(rule.id, orgId, parsed.trigger, rule.name);
          return rule.id;
        },
      });
    }

    return {
      rules: created,
      activation: {
        total: registrableRules.length,
        registered: activationResult.completed.length,
        failed: activationResult.failed.length,
        retrying: activationResult.failed.length,
      },
    };
  }

  async deactivatePack(orgId: string, packId: string) {
    const db = getDb();
    const packRules = await db
      .select({ id: rules.id, triggerType: rules.triggerType, triggerConfig: rules.triggerConfig })
      .from(rules)
      .where(and(eq(rules.orgId, orgId), eq(rules.packId, packId)))
      .limit(200);

    const schedulableRules = packRules.filter(r => r.triggerType !== 'webhook');

    const deactivationResult = await parallelBatch({
      items: schedulableRules,
      concurrency: appConfig.concurrency.packDeactivation,
      deadlineMs: appConfig.deadlines.packDeactivationMs,
      label: 'deactivatePack',
      operation: async (rule) => {
        await this.scheduler.removeRuleJob({
          id: rule.id,
          trigger: rule.triggerConfig as { type: 'schedule' | 'webhook' | 'poll'; cron?: string; interval?: string },
        });
        return rule.id;
      },
    });

    await db.delete(rules).where(and(eq(rules.orgId, orgId), eq(rules.packId, packId)));

    return {
      deleted: packRules.length,
      deactivation: {
        total: schedulableRules.length,
        succeeded: deactivationResult.completed.length,
        failed: deactivationResult.failed.length,
        abortedByDeadline: deactivationResult.abortedByDeadline,
      },
    };
  }

  async retrySchedulerRegistration(ruleId: string, orgId: string) {
    const rule = await this.findByIdAndOrg(ruleId, orgId);
    if (!rule) throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });

    const parsed = this.parser.parseOne(rule.yamlSource);
    await this.updateSchedulerStatus(ruleId, 'pending_registration');

    try {
      await this.scheduler.registerRule({ id: ruleId, trigger: parsed.trigger });
      const db = getDb();
      await db.update(rules).set({
        schedulerStatus: 'registered',
        schedulerLastVerifiedAt: new Date(),
      }).where(eq(rules.id, ruleId));
      return { ...rule, schedulerStatus: 'registered' };
    } catch (error) {
      await this.updateSchedulerStatus(ruleId, 'registration_failed');
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Scheduler registration failed. The scheduler service may be unavailable.',
        status: HttpStatus.SERVICE_UNAVAILABLE,
      });
    }
  }

  private async updateSchedulerStatus(ruleId: string, status: string): Promise<void> {
    const db = getDb();
    await db.update(rules).set({ schedulerStatus: status }).where(eq(rules.id, ruleId));
  }

  private async scheduleRetryRegistration(
    ruleId: string,
    orgId: string,
    trigger: { type: string; cron?: string; interval?: string },
    ruleName: string,
  ): Promise<void> {
    await this.retryQueue.add('scheduler-retry', {
      ruleId,
      orgId,
      trigger,
      ruleName,
      attempt: 1,
      maxAttempts: 2,
    }, {
      delay: 10_000,
      attempts: 1,
      removeOnComplete: { count: 20 },
      removeOnFail: { count: 10 },
    }).catch((err) => logger.error({ err, ruleId }, 'Failed to queue scheduler retry'));
  }

  private buildRuleInsertValues(
    orgId: string,
    parsedRules: Array<{ yaml: string; parsed: RuleInput }>,
    options?: { packId?: string; createdBy?: string; callerRole?: string },
  ) {
    return parsedRules.map(({ yaml, parsed }) => ({
      orgId,
      name: parsed.name,
      description: parsed.description ?? null,
      yamlSource: yaml,
      parsedRule: parsed,
      triggerType: parsed.trigger.type,
      triggerConfig: parsed.trigger,
      conditionConfig: parsed.condition ?? null,
      actionConfig: parsed.action,
      scheduleGuard: parsed.schedule_guard ? {
        duringBusinessHours: parsed.schedule_guard.during_business_hours,
        excludeFreezeWindows: parsed.schedule_guard.exclude_freeze_windows,
        daysOfWeek: parsed.schedule_guard.days_of_week,
      } : null,
      webhookSecret: parsed.trigger.type === 'webhook' ? randomBytes(32).toString('hex') : null,
      packId: options?.packId ?? null,
      createdBy: options?.createdBy ?? null,
      ...(options?.callerRole === 'member' ? { mode: RULE_MODES.SHADOW, enabled: true } : {}),
    }));
  }

  private async enforceRuleLimit(orgId: string, orgPlan: PlanType) {
    const limit = PLAN_LIMITS[orgPlan].maxRules;
    if (limit === -1) return;

    const currentCount = await this.countByOrg(orgId);
    if (currentCount >= limit) {
      throw new AppException({ code: 'PLAN_LIMIT_EXCEEDED', message: `You've reached the ${limit}-rule limit on the ${orgPlan} plan. Upgrade to create more rules.`, status: HttpStatus.FORBIDDEN, details: { resource: 'rules' } });
    }
  }

  async prioritizeForDowngrade(orgId: string, keepIds: string[]): Promise<void> {
    const db = getDb();
    const [org] = await db
      .select({ plan: organizations.plan })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    const plan = (org?.plan ?? 'free') as PlanType;
    const limit = PLAN_LIMITS[plan].maxRules;

    if (keepIds.length > limit) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: `Cannot keep more than ${limit} rules on the ${plan} plan.`,
        status: HttpStatus.BAD_REQUEST,
      });
    }

    if (keepIds.length === 0) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Must keep at least 1 rule active.',
        status: HttpStatus.BAD_REQUEST,
      });
    }

    let disabledRuleIds: string[] = [];
    let restoredKeepIds: string[] = [];

    await db.transaction(async (tx) => {
      const rulesToRestore = await tx
        .select()
        .from(rules)
        .where(
          and(
            eq(rules.orgId, orgId),
            eq(rules.disabledByDowngrade, true),
            inArray(rules.id, keepIds),
          ),
        )
        .limit(500);

      if (rulesToRestore.length > 0) {
        restoredKeepIds = rulesToRestore.map(r => r.id);

        const restoreGroups = new Map<string, string[]>();
        for (const rule of rulesToRestore) {
          const targetMode = rule.previousMode ?? RULE_MODES.SHADOW;
          const group = restoreGroups.get(targetMode) ?? [];
          group.push(rule.id);
          restoreGroups.set(targetMode, group);
        }

        for (const [targetMode, ids] of restoreGroups) {
          await tx
            .update(rules)
            .set({
              mode: targetMode,
              enabled: true,
              disabledByDowngrade: false,
              previousMode: null,
              updatedAt: new Date(),
            })
            .where(inArray(rules.id, ids));
        }

        const nonWebhookRestoredIds = rulesToRestore.filter(r => r.triggerType !== 'webhook').map(r => r.id);
        if (nonWebhookRestoredIds.length > 0) {
          await tx.update(rules)
            .set({ schedulerStatus: 'pending_registration', schedulerLastVerifiedAt: null })
            .where(inArray(rules.id, nonWebhookRestoredIds));
        }
      }

      const activeRules = await tx
        .select()
        .from(rules)
        .where(
          and(
            eq(rules.orgId, orgId),
            sql`${rules.mode} != ${RULE_MODES.DISABLED}`,
            not(inArray(rules.id, keepIds)),
          ),
        )
        .limit(500);

      if (activeRules.length > 0) {
        disabledRuleIds = activeRules.map(r => r.id);

        const modeGroups = new Map<string, string[]>();
        for (const rule of activeRules) {
          const group = modeGroups.get(rule.mode) ?? [];
          group.push(rule.id);
          modeGroups.set(rule.mode, group);
        }

        for (const [mode, ids] of modeGroups) {
          await tx
            .update(rules)
            .set({
              previousMode: mode,
              mode: RULE_MODES.DISABLED,
              enabled: false,
              disabledByDowngrade: true,
              updatedAt: new Date(),
            })
            .where(inArray(rules.id, ids));
        }
      }
    });

    if (restoredKeepIds.length > 0) {
      void this.registerRestoredRules(restoredKeepIds)
        .catch(err => logger.error({ error: String(err), orgId }, 'Failed to register restored keepIds rules during prioritizeForDowngrade'));
    }

    if (disabledRuleIds.length > 0) {
      void this.removeRuleJobs(disabledRuleIds)
        .catch(err => logger.error({ error: String(err), orgId }, 'Failed to remove scheduler jobs during prioritizeForDowngrade'));
    }
  }

  async restoreDowngradedRules(orgId: string): Promise<{ restoredCount: number; byMode: Record<string, number>; schedulerFailures: Array<{ id: string; name: string }> }> {
    const db = getDb();

    const downgradedRules = await db
      .select()
      .from(rules)
      .where(
        and(
          eq(rules.orgId, orgId),
          eq(rules.disabledByDowngrade, true),
        ),
      )
      .limit(500);

    if (downgradedRules.length === 0) return { restoredCount: 0, byMode: {}, schedulerFailures: [] };

    const restoreGroups = new Map<string, string[]>();
    for (const rule of downgradedRules) {
      const targetMode = rule.previousMode ?? RULE_MODES.SHADOW;
      const group = restoreGroups.get(targetMode) ?? [];
      group.push(rule.id);
      restoreGroups.set(targetMode, group);
    }

    const nonWebhookIds = downgradedRules.filter(r => r.triggerType !== 'webhook').map(r => r.id);

    await db.transaction(async (tx) => {
      for (const [targetMode, ids] of restoreGroups) {
        await tx
          .update(rules)
          .set({
            mode: targetMode,
            enabled: true,
            disabledByDowngrade: false,
            previousMode: null,
            updatedAt: new Date(),
          })
          .where(inArray(rules.id, ids));
      }

      if (nonWebhookIds.length > 0) {
        await tx.update(rules)
          .set({ schedulerStatus: 'pending_registration', schedulerLastVerifiedAt: null })
          .where(inArray(rules.id, nonWebhookIds));
      }
    });

    const ruleIds = downgradedRules.map(r => r.id);
    const schedulerResult = await this.registerRestoredRules(ruleIds);

    const byMode: Record<string, number> = {};
    for (const [mode, ids] of restoreGroups) {
      byMode[mode] = ids.length;
    }

    logger.info({ orgId, restoredCount: downgradedRules.length, byMode, schedulerFailures: schedulerResult.failed.length }, 'Downgraded rules restored');
    return { restoredCount: downgradedRules.length, byMode, schedulerFailures: schedulerResult.failed };
  }

  async registerRestoredRules(ruleIds: string[]): Promise<{ registered: number; failed: Array<{ id: string; name: string }> }> {
    if (ruleIds.length === 0) return { registered: 0, failed: [] };

    const db = getDb();
    const rulesToRegister = await db
      .select({ id: rules.id, name: rules.name, triggerType: rules.triggerType, triggerConfig: rules.triggerConfig, orgId: rules.orgId })
      .from(rules)
      .where(inArray(rules.id, ruleIds))
      .limit(500);

    const nonWebhookIds = rulesToRegister.filter(r => r.triggerType !== 'webhook').map(r => r.id);
    if (nonWebhookIds.length > 0) {
      await db.update(rules)
        .set({ schedulerStatus: 'pending_registration', schedulerLastVerifiedAt: null })
        .where(and(inArray(rules.id, nonWebhookIds), ne(rules.schedulerStatus, 'pending_registration')));
    }

    const schedulableRules = rulesToRegister.filter(rule => {
      if (rule.triggerType === 'webhook') return false;
      const triggerType = (rule.triggerConfig as { type?: string })?.type;
      return triggerType === 'schedule' || triggerType === 'poll';
    });

    const invalidRules = rulesToRegister.filter(rule => {
      if (rule.triggerType === 'webhook') return false;
      const triggerType = (rule.triggerConfig as { type?: string })?.type;
      return !triggerType || (triggerType !== 'schedule' && triggerType !== 'poll');
    });
    if (invalidRules.length > 0) {
      const invalidIds = invalidRules.map(r => r.id);
      await db.update(rules)
        .set({ schedulerStatus: 'not_applicable' })
        .where(inArray(rules.id, invalidIds));
      for (const r of invalidRules) {
        logger.warn({ ruleId: r.id, triggerConfig: r.triggerConfig }, 'Rule has invalid triggerConfig.type — marking as not_applicable');
      }
    }

    const registrationResult = await parallelBatch({
      items: schedulableRules,
      concurrency: appConfig.concurrency.rulesAudit,
      deadlineMs: appConfig.deadlines.packRestorationMs,
      label: 'registerRestoredRules',
      operation: async (rule) => {
        await this.scheduler.registerRule({
          id: rule.id,
          trigger: rule.triggerConfig as { type: 'schedule' | 'webhook' | 'poll'; cron?: string; interval?: string },
        });
        return rule.id;
      },
    });

    if (registrationResult.completed.length > 0) {
      await db.update(rules).set({
        schedulerStatus: 'registered',
        schedulerLastVerifiedAt: new Date(),
      }).where(inArray(rules.id, registrationResult.completed));
    }

    const failedRules = registrationResult.failed.map(({ item, error }) => {
      const rule = item as typeof schedulableRules[number];
      logger.error({ error, ruleId: rule.id }, 'Failed to register restored rule with scheduler');
      return rule;
    });

    const failed: Array<{ id: string; name: string }> = failedRules.map(r => ({ id: r.id, name: r.name }));

    if (failedRules.length > 0) {
      const failedIds = failedRules.map(r => r.id);
      await db.update(rules)
        .set({ schedulerStatus: 'registration_failed' })
        .where(inArray(rules.id, failedIds));

      await parallelBatch({
        items: failedRules,
        concurrency: appConfig.concurrency.rulesAudit,
        deadlineMs: appConfig.deadlines.packRestorationMs,
        label: 'registerRestoredRules:retryScheduling',
        operation: async (rule) => {
          await this.scheduleRetryRegistration(
            rule.id,
            rule.orgId,
            rule.triggerConfig as { type: string; cron?: string; interval?: string },
            rule.name,
          );
          return rule.id;
        },
      });
    }

    const registered = registrationResult.completed.length + invalidRules.length;
    return { registered, failed };
  }

  async removeRuleJobs(ruleIds: string[]): Promise<void> {
    if (ruleIds.length === 0) return;

    const db = getDb();
    const rulesToRemove = await db
      .select({ id: rules.id, triggerType: rules.triggerType, triggerConfig: rules.triggerConfig })
      .from(rules)
      .where(inArray(rules.id, ruleIds))
      .limit(500);

    const schedulableRules = rulesToRemove.filter(r => r.triggerType !== 'webhook');

    const result = await parallelBatch({
      items: schedulableRules,
      concurrency: appConfig.concurrency.packDeactivation,
      deadlineMs: appConfig.deadlines.packDeactivationMs,
      label: 'removeRuleJobs',
      operation: async (rule) => {
        await this.scheduler.removeRuleJob({
          id: rule.id,
          trigger: rule.triggerConfig as { type: 'schedule' | 'webhook' | 'poll'; cron?: string; interval?: string },
        });
        return rule.id;
      },
    });

    if (result.failed.length > 0 || result.abortedByDeadline > 0) {
      logger.warn(
        { failed: result.failed.length, aborted: result.abortedByDeadline, total: schedulableRules.length },
        'removeRuleJobs: some jobs could not be removed (best-effort cleanup)',
      );
    }
  }
}
