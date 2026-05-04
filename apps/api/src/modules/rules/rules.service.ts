import { Injectable, HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app-exception';
import { getDb, rules } from '@tinyops/db';
import { eq, and, sql, isNull } from 'drizzle-orm';
import { randomBytes } from 'crypto';
import { PLAN_LIMITS, type PlanType, type RuleMode } from '@tinyops/shared';
import { RuleParserService } from './rule-parser.service';
import { RuleValidatorService } from './rule-validator.service';
import { SchedulerService } from '../scheduler/scheduler.service';

@Injectable()
export class RulesService {
  constructor(
    private readonly parser: RuleParserService,
    private readonly validator: RuleValidatorService,
    private readonly scheduler: SchedulerService,
  ) {}

  async create(orgId: string, yamlSource: string, orgPlan: PlanType, userId?: string) {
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
      })
      .returning();

    try {
      await this.scheduler.registerRule({
        id: rule.id,
        trigger: parsed.trigger,
      });
    } catch {
      // Rule created in DB but scheduler failed — rule will work on next app restart
    }

    return rule;
  }

  async createBatch(orgId: string, yamlSource: string, orgPlan: PlanType) {
    const { rules: parsedRules, errors } = this.parser.parse(yamlSource);
    if (parsedRules.length === 0) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'No valid rules found', status: HttpStatus.BAD_REQUEST, details: { errors } });
    }

    for (const parsed of parsedRules) {
      this.validator.validate(parsed, orgPlan);
    }

    const limit = PLAN_LIMITS[orgPlan].maxRules;
    if (limit !== -1) {
      const currentCount = await this.countByOrg(orgId);
      if (currentCount + parsedRules.length > limit) {
        throw new AppException({ code: 'PLAN_LIMIT_EXCEEDED', message: `Creating ${parsedRules.length} rules would exceed your ${orgPlan} plan limit (${currentCount}/${limit} used). Upgrade or reduce to ${limit - currentCount} rules.`, status: HttpStatus.FORBIDDEN, details: { resource: 'rules' } });
      }
    }

    const created = [];
    for (const parsed of parsedRules) {
      const rule = await this.create(orgId, this.serializeRule(parsed), orgPlan);
      created.push(rule);
    }
    return { created, errors };
  }

  private serializeRule(parsed: ReturnType<typeof this.parser.parseOne>): string {
    const lines = [`name: ${parsed.name}`];
    if (parsed.schedule_guard) {
      lines.push(`schedule_guard:`);
      if (parsed.schedule_guard.during_business_hours !== undefined) {
        lines.push(`  during_business_hours: ${parsed.schedule_guard.during_business_hours}`);
      }
      if (parsed.schedule_guard.exclude_freeze_windows !== undefined) {
        lines.push(`  exclude_freeze_windows: ${parsed.schedule_guard.exclude_freeze_windows}`);
      }
      if (parsed.schedule_guard.days_of_week) {
        lines.push(`  days_of_week: [${parsed.schedule_guard.days_of_week.join(', ')}]`);
      }
    }
    lines.push(`trigger:`);
    lines.push(`  type: ${parsed.trigger.type}`);
    if ('cron' in parsed.trigger) lines.push(`  cron: "${parsed.trigger.cron}"`);
    if ('event' in parsed.trigger) lines.push(`  event: ${parsed.trigger.event}`);
    if ('interval' in parsed.trigger) lines.push(`  interval: "${parsed.trigger.interval}"`);
    if (parsed.condition) {
      lines.push(`condition:`);
      lines.push(`  provider: ${parsed.condition.provider}`);
      lines.push(`  check: ${parsed.condition.check}`);
      lines.push(`  operator: ${parsed.condition.operator}`);
      if (parsed.condition.value !== undefined) lines.push(`  value: ${parsed.condition.value}`);
    }
    lines.push(`action:`);
    lines.push(`  provider: ${parsed.action.provider}`);
    lines.push(`  method: ${parsed.action.method}`);
    lines.push(`  params:`);
    for (const [k, v] of Object.entries(parsed.action.params)) {
      lines.push(`    ${k}: "${v}"`);
    }
    return lines.join('\n');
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

    if (existing.mode !== 'disabled') {
      try {
        await this.scheduler.registerRule(
          { id: updated.id, trigger: parsed.trigger },
          {
            id: existing.id,
            trigger: oldTrigger as { type: 'schedule' | 'webhook' | 'poll'; cron?: string; interval?: string },
          },
        );
      } catch {
        // Scheduler failed — rule updated in DB, scheduler state may be stale until restart
      }
    }

    return updated;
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

  async findByOrg(orgId: string, page = 1, pageSize = 20) {
    const db = getDb();
    const offset = (page - 1) * pageSize;
    const data = await db
      .select()
      .from(rules)
      .where(eq(rules.orgId, orgId))
      .limit(pageSize)
      .offset(offset);

    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(rules)
      .where(eq(rules.orgId, orgId));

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
    const newMode: RuleMode = existing.mode === 'disabled' ? 'live' : 'disabled';
    return this.setMode(id, orgId, newMode);
  }

  async setMode(id: string, orgId: string, mode: RuleMode) {
    const existing = await this.findByIdAndOrg(id, orgId);
    if (!existing) throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });

    const db = getDb();
    const updates: Record<string, unknown> = {
      mode,
      enabled: mode !== 'disabled',
      updatedAt: new Date(),
    };

    if (mode === 'shadow') {
      updates.shadowSuccessCount = 0;
      updates.shadowEvaluationCount = 0;
    }

    const [updated] = await db
      .update(rules)
      .set(updates)
      .where(and(eq(rules.id, id), eq(rules.orgId, orgId)))
      .returning();

    try {
      if (mode === 'disabled') {
        await this.scheduler.removeRuleJob({
          id: updated.id,
          trigger: updated.triggerConfig as { type: 'schedule' | 'webhook' | 'poll'; cron?: string; interval?: string },
        });
      } else {
        await this.scheduler.registerRule({
          id: updated.id,
          trigger: updated.triggerConfig as { type: 'schedule' | 'webhook' | 'poll'; cron?: string; interval?: string },
        });
      }
    } catch {
      // Scheduler state may be stale until restart
    }

    return updated;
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
      if (row.mode === 'disabled') disabled += row.count;
      if (row.lastStatus === 'failure' && row.mode !== 'disabled') failing += row.count;
    }

    return { failing, disabled, total };
  }

  async countByOrg(orgId: string): Promise<number> {
    const db = getDb();
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(rules)
      .where(and(eq(rules.orgId, orgId), isNull(rules.packId)));
    return count;
  }

  async updateRateLimit(id: string, orgId: string, webhookRateLimit: number | null) {
    const db = getDb();
    await db
      .update(rules)
      .set({ webhookRateLimit } as any)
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
      .select()
      .from(rules)
      .where(and(eq(rules.orgId, orgId), eq(rules.packId, packId)));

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

    const created = [];
    for (const yaml of rulesYaml) {
      const parsed = this.parser.parseOne(yaml);
      this.validator.validate(parsed, orgPlan);

      const [rule] = await db
        .insert(rules)
        .values({
          orgId,
          name: parsed.name,
          description: parsed.description,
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
          packId,
        })
        .returning();
      created.push(rule);

      if (parsed.trigger.type !== 'webhook') {
        try {
          await this.scheduler.registerRule({ id: rule.id, trigger: parsed.trigger });
        } catch {
          // Rule created, scheduler will pick up on restart
        }
      }
    }
    return created;
  }

  async deactivatePack(orgId: string, packId: string) {
    const db = getDb();
    const packRules = await db
      .select()
      .from(rules)
      .where(and(eq(rules.orgId, orgId), eq(rules.packId, packId)));

    for (const rule of packRules) {
      if (rule.triggerType !== 'webhook') {
        try {
          await this.scheduler.removeRuleJob({
            id: rule.id,
            trigger: rule.triggerConfig as { type: 'schedule' | 'webhook' | 'poll'; cron?: string; interval?: string },
          });
        } catch {
          // Best-effort cleanup
        }
      }
    }

    await db.delete(rules).where(and(eq(rules.orgId, orgId), eq(rules.packId, packId)));
    return { deleted: packRules.length };
  }

  private async enforceRuleLimit(orgId: string, orgPlan: PlanType) {
    const limit = PLAN_LIMITS[orgPlan].maxRules;
    if (limit === -1) return;

    const currentCount = await this.countByOrg(orgId);
    if (currentCount >= limit) {
      throw new AppException({ code: 'PLAN_LIMIT_EXCEEDED', message: `You've reached the ${limit}-rule limit on the ${orgPlan} plan. Upgrade to create more rules.`, status: HttpStatus.FORBIDDEN, details: { resource: 'rules' } });
    }
  }
}
