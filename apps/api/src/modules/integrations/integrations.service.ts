import { Injectable, HttpStatus, Inject } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import type IORedis from 'ioredis';
import { logger } from '../../common/logger';
import { QUEUE_NAMES } from '../../common/queue-config';

const log = logger.child({ service: 'IntegrationsService' });
import { getDb, integrations, rules, organizations, integrationHealthTransitions } from '@tinyops/db';
import { eq, and, or, sql, inArray, gte, lt, desc, isNotNull } from 'drizzle-orm';
import { PLAN_LIMITS, RULE_MODES, TIME_MS, getIntegrationTier, type Provider, type PlanType, type IntegrationBridge } from '@tinyops/shared';
import { encryptCredentials, decryptCredentials } from './credential-encryption';
import { BaseProvider, type ProviderContext } from './base.provider';
import { GitHubProvider } from './providers/github.provider';
import { VercelProvider } from './providers/vercel.provider';
import { SupabaseProvider } from './providers/supabase.provider';
import { SlackProvider } from './providers/slack.provider';
import { EmailProvider } from './providers/email.provider';
import { AppException } from '../../common/app-exception';
import { NotificationsService } from '../notifications/notifications.service';
import { RecipientResolver } from '../notifications/recipient-resolver';
import { appConfig } from '../../common/app-config';
import { BoundedMap } from '../../common/bounded-map';
import { CACHE_NAMES } from '../../common/cache-names';
import { AuditWriterService } from '../../common/services/audit-writer.service';

const HEALTH_CACHE_TTL_MS = 10 * 60 * 1000;

const PROVIDER_VERIFY_URLS: Record<string, string> = {
  github: 'https://api.github.com/user',
  vercel: 'https://api.vercel.com/v2/user',
};

@Injectable()
export class IntegrationsService implements IntegrationBridge {
  private providers: Map<string, BaseProvider> = new Map();
  private readonly healthFallback = new BoundedMap<string, { healthy: boolean; checkedAt: number }>({
    maxSize: 500,
    ttlMs: 24 * 60 * 60 * 1000,
    mode: 'count',
    name: CACHE_NAMES.INTEGRATION_HEALTH,
  });
  private readonly inFlightChecks = new BoundedMap<string, Promise<{ healthy: boolean; checkedAt: number }>>({
    maxSize: 500,
    ttlMs: 60_000,
    mode: 'count',
    name: CACHE_NAMES.INTEGRATION_IN_FLIGHT,
  });

  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly recipientResolver: RecipientResolver,
    @Inject('REDIS') private readonly redis: IORedis | null,
    @InjectQueue(QUEUE_NAMES.SUGGESTIONS_SCAN) private readonly suggestionsScanQueue: Queue,
    private readonly auditWriter: AuditWriterService,
  ) {
    const providerInstances: BaseProvider[] = [
      new GitHubProvider(),
      new VercelProvider(),
      new SupabaseProvider(),
      new SlackProvider(),
      new EmailProvider(),
    ];
    for (const p of providerInstances) {
      this.providers.set(p.name, p);
    }
  }

  getProvider(name: string): BaseProvider {
    const provider = this.providers.get(name);
    if (!provider) throw new AppException({ code: 'VALIDATION_FAILED', message: `Unknown provider: ${name}`, status: HttpStatus.BAD_REQUEST });
    return provider;
  }

  async connect(orgId: string, providerName: string, credentials: Record<string, unknown>, userId?: string) {
    const provider = this.getProvider(providerName);
    const { valid, enriched } = await provider.validateCredentials(credentials);
    if (!valid) throw new AppException({ code: 'VALIDATION_FAILED', message: 'Invalid credentials', status: HttpStatus.BAD_REQUEST });

    const orgAvatarUrl = enriched._orgAvatarUrl as string | undefined;
    delete enriched._orgAvatarUrl;

    const encrypted = encryptCredentials(enriched);
    const config = credentials.repo ? { hasLegacyRepo: true } : {};
    const db = getDb();

    const existing = await db
      .select()
      .from(integrations)
      .where(and(eq(integrations.orgId, orgId), eq(integrations.provider, providerName)))
      .limit(1);

    if (existing.length === 0) {
      await this.enforceIntegrationTier(orgId, providerName);
      await this.enforceIntegrationLimit(orgId);
    }

    if (existing.length > 0) {
      const [updated] = await db
        .update(integrations)
        .set({ credentials: encrypted, config, status: 'active', updatedAt: new Date() })
        .where(eq(integrations.id, existing[0].id))
        .returning({
          id: integrations.id,
          provider: integrations.provider,
          status: integrations.status,
          config: integrations.config,
          createdAt: integrations.createdAt,
          updatedAt: integrations.updatedAt,
        });

      if (providerName === 'github' && orgAvatarUrl) {
        await db
          .update(organizations)
          .set({ githubAvatarUrl: orgAvatarUrl })
          .where(eq(organizations.id, orgId));
      }

      const disabledRules = await db
        .select({ id: rules.id, name: rules.name, previousMode: rules.previousMode })
        .from(rules)
        .where(
          and(
            eq(rules.orgId, orgId),
            eq(rules.mode, RULE_MODES.DISABLED),
            isNotNull(rules.previousMode),
            or(
              sql`${rules.conditionConfig}->>'provider' = ${providerName}`,
              sql`${rules.actionConfig}->>'provider' = ${providerName}`,
            ),
          ),
        )
        .limit(500);

      const reenabledRules: { id: string; name: string; mode: string }[] = [];

      if (disabledRules.length > 0) {
        const restoreGroups = new Map<string, string[]>();
        for (const rule of disabledRules) {
          const targetMode = rule.previousMode ?? RULE_MODES.SHADOW;
          const group = restoreGroups.get(targetMode) ?? [];
          group.push(rule.id);
          restoreGroups.set(targetMode, group);
        }

        for (const [targetMode, ids] of restoreGroups) {
          // eslint-disable-next-line tinyops/no-await-in-loop -- batch update grouped by mode, max 3 iterations
          const updated = await db
            .update(rules)
            .set({
              mode: targetMode,
              enabled: true,
              previousMode: null,
              updatedAt: new Date(),
            })
            .where(inArray(rules.id, ids))
            .returning({ id: rules.id, name: rules.name });

          for (const r of updated) {
            reenabledRules.push({ ...r, mode: targetMode });
          }
        }

        log.info({ orgId, provider: providerName, count: reenabledRules.length }, 'Re-enabled rules after integration reconnect');

        if (userId) {
          this.auditWriter.write({
            orgId,
            actorId: userId,
            action: 'rules.mode_restored',
            resourceType: 'rule',
            resourceId: null,
            resourceName: null,
            metadata: {
              provider: providerName,
              rules: reenabledRules.map(r => ({ id: r.id, name: r.name, restoredMode: r.mode })),
            },
          }).catch((err) => log.error({ err, orgId }, 'Failed to write mode restoration audit event'));
        }
      }

      return {
        id: updated.id,
        provider: updated.provider,
        status: updated.status,
        config: updated.config,
        createdAt: updated.createdAt,
        updatedAt: updated.updatedAt,
        _username: enriched._username,
        reenabledRules,
        isReconnect: true,
      };
    }

    const [created] = await db
      .insert(integrations)
      .values({
        orgId,
        provider: providerName,
        credentials: encrypted,
        config,
        status: 'active',
      })
      .returning({
        id: integrations.id,
        provider: integrations.provider,
        status: integrations.status,
        config: integrations.config,
        createdAt: integrations.createdAt,
        updatedAt: integrations.updatedAt,
      });

    if (providerName === 'github' && orgAvatarUrl) {
      await db
        .update(organizations)
        .set({ githubAvatarUrl: orgAvatarUrl })
        .where(eq(organizations.id, orgId));
    }

    const displayName = providerName.charAt(0).toUpperCase() + providerName.slice(1);
    this.notificationsService.notify({
      orgId,
      category: 'integration_issues',
      title: `${displayName} connected`,
      body: `Your ${displayName} integration is active. Rules depending on ${displayName} will now execute.`,
      actionUrl: '/integrations',
      resourceType: 'integration',
      resourceId: created.id,
      severity: 'success',
      recipients: await this.recipientResolver.resolve(orgId, 'integration_issues'),
    }).catch((error) => log.error({ error: String(error) }, 'Failed to send integration notification'));

    this.suggestionsScanQueue.add('scan-org', { orgId, trigger: 'onboard' })
      .catch((error) => log.error({ error: String(error) }, 'Failed to enqueue post-connect suggestion scan'));

    return {
      id: created.id,
      provider: created.provider,
      status: created.status,
      config: created.config,
      createdAt: created.createdAt,
      updatedAt: created.updatedAt,
      _username: enriched._username,
    };
  }

  async disconnect(orgId: string, providerName: string) {
    const db = getDb();
    const [integration] = await db
      .select()
      .from(integrations)
      .where(and(eq(integrations.orgId, orgId), eq(integrations.provider, providerName)))
      .limit(1);

    if (!integration) throw new AppException({ code: 'NOT_FOUND', message: `Integration ${providerName} not found`, status: HttpStatus.NOT_FOUND, recoverable: false });

    const dependentRules = await db
      .select({ id: rules.id, name: rules.name, mode: rules.mode })
      .from(rules)
      .where(
        and(
          eq(rules.orgId, orgId),
          sql`${rules.mode} != ${RULE_MODES.DISABLED}`,
          or(
            sql`${rules.conditionConfig}->>'provider' = ${providerName}`,
            sql`${rules.actionConfig}->>'provider' = ${providerName}`,
          ),
        ),
      )
      .limit(500);

    if (dependentRules.length > 0) {
      const modeGroups = new Map<string, string[]>();
      for (const rule of dependentRules) {
        const ids = modeGroups.get(rule.mode) ?? [];
        ids.push(rule.id);
        modeGroups.set(rule.mode, ids);
      }
      for (const [mode, ids] of modeGroups) {
        // eslint-disable-next-line tinyops/no-await-in-loop -- batch update grouped by mode, max 3 iterations
        await db
          .update(rules)
          .set({
            previousMode: mode,
            mode: RULE_MODES.DISABLED,
            enabled: false,
            updatedAt: new Date(),
          })
          .where(inArray(rules.id, ids));
      }
    }

    await db.delete(integrations).where(eq(integrations.id, integration.id));

    this.markStaleSuggestions(orgId, providerName);

    return {
      disconnected: true,
      disabledRules: dependentRules.map((r) => ({ id: r.id, name: r.name })),
    };
  }

  private markStaleSuggestions(orgId: string, provider: string): void {
    const { suggestions } = require('@tinyops/db');
    const db = getDb();
    db.update(suggestions)
      .set({ status: 'expired', updatedAt: new Date() })
      .where(and(eq(suggestions.orgId, orgId), eq(suggestions.source, provider), eq(suggestions.status, 'active')))
      .then(() => log.info({ orgId, provider }, 'Marked suggestions stale after disconnect'))
      .catch((err: unknown) => log.error({ err, orgId, provider }, 'Failed to mark suggestions stale'));
  }

  async listByOrg(orgId: string) {
    const db = getDb();
    const connected = await db
      .select({
        id: integrations.id,
        provider: integrations.provider,
        status: integrations.status,
        config: integrations.config,
        createdAt: integrations.createdAt,
        updatedAt: integrations.updatedAt,
      })
      .from(integrations)
      .where(eq(integrations.orgId, orgId));
    return connected;
  }

  async getCredentials(orgId: string, providerName: string): Promise<Record<string, unknown>> {
    const db = getDb();
    const [integration] = await db
      .select()
      .from(integrations)
      .where(and(eq(integrations.orgId, orgId), eq(integrations.provider, providerName)))
      .limit(1);

    if (!integration) throw new AppException({ code: 'NOT_FOUND', message: `Integration ${providerName} not connected`, status: HttpStatus.NOT_FOUND, recoverable: false });
    return decryptCredentials(integration.credentials as string);
  }

  private static readonly FETCH_DATA_TIMEOUT_MS = 30_000;

  async fetchData(orgId: string, provider: string, check: string, context?: ProviderContext): Promise<unknown> {
    const start = Date.now();
    const creds = await this.getCredentials(orgId, provider);
    let timer: ReturnType<typeof setTimeout>;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`fetchData timed out after ${IntegrationsService.FETCH_DATA_TIMEOUT_MS}ms (provider=${provider}, check=${check})`)), IntegrationsService.FETCH_DATA_TIMEOUT_MS);
    });
    try {
      const result = await Promise.race([
        this.getProvider(provider).fetchData(creds, check, context),
        timeout,
      ]);
      log.info({ provider, check, durationMs: Date.now() - start, orgId }, 'integration.fetchData.success');
      return result;
    } catch (err) {
      const durationMs = Date.now() - start;
      const isTimeout = durationMs >= IntegrationsService.FETCH_DATA_TIMEOUT_MS;
      const isRateLimit = (err as Error).message?.includes('rate limit') || (err as Error).message?.includes('403');
      log.error({ provider, check, durationMs, orgId, isTimeout, isRateLimit, error: String(err) }, 'integration.fetchData.failure');
      throw err;
    } finally {
      clearTimeout(timer!);
    }
  }

  async executeAction(
    orgId: string,
    provider: string,
    method: string,
    params: Record<string, unknown>,
    context?: ProviderContext,
  ) {
    const start = Date.now();
    const creds = await this.getCredentials(orgId, provider);
    const result = await this.getProvider(provider).executeAction(creds, method, params, context);
    log.info({ provider, method, durationMs: Date.now() - start, orgId }, 'integration.executeAction.success');
    void this.recordIntegrationSuccess(orgId, provider, method);
    return result;
  }

  async listRepos(
    orgId: string,
    providerName: string,
    options: { page?: number; perPage?: number; search?: string },
  ) {
    if (providerName !== 'github') {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'Repo listing is only supported for GitHub', status: HttpStatus.BAD_REQUEST });
    }
    const creds = await this.getCredentials(orgId, providerName);
    const provider = this.getProvider(providerName) as GitHubProvider;
    return provider.listRepos(creds, options);
  }

  async forceCheckHealth(orgId: string, providerName: string): Promise<{
    healthy: boolean;
    checkedAt: number;
    transitionDetected: boolean;
    previousStatus?: boolean;
  }> {
    const cacheKey = `${orgId}:${providerName}`;
    const previousHealth = await this.getCachedHealth(cacheKey);
    if (this.redis) {
      try { await this.redis.del(`health:${cacheKey}`); } catch { /* best-effort */ }
    }
    this.healthFallback.delete(cacheKey);
    const result = await this.checkHealth(orgId, providerName, previousHealth?.healthy);
    const transitionDetected = previousHealth?.healthy !== undefined && previousHealth.healthy !== result.healthy;
    return {
      ...result,
      transitionDetected,
      previousStatus: previousHealth?.healthy,
    };
  }

  async checkHealth(orgId: string, providerName: string, previousHealthOverride?: boolean): Promise<{ healthy: boolean; checkedAt: number }> {
    const cacheKey = `${orgId}:${providerName}`;
    const cached = await this.getCachedHealth(cacheKey);

    if (cached?.fresh) {
      return { healthy: cached.healthy, checkedAt: cached.checkedAt };
    }

    const inflightKey = `${orgId}:${providerName}`;
    const existing = this.inFlightChecks.get(inflightKey);
    if (existing) return existing;

    const promise = this.executeHealthCheck(orgId, providerName, cacheKey, cached?.healthy, previousHealthOverride);
    this.inFlightChecks.set(inflightKey, promise);
    try {
      return await promise;
    } finally {
      this.inFlightChecks.delete(inflightKey);
    }
  }

  private async executeHealthCheck(
    orgId: string,
    providerName: string,
    cacheKey: string,
    cachedHealthy: boolean | undefined,
    previousHealthOverride: boolean | undefined,
  ): Promise<{ healthy: boolean; checkedAt: number }> {
    try {
      const wasHealthy = previousHealthOverride ?? cachedHealthy;

      let healthy: boolean;
      try {
        const creds = await this.getCredentials(orgId, providerName);
        const provider = this.getProvider(providerName);
        let timer: ReturnType<typeof setTimeout>;
        const timeout = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Health check timed out')), appConfig.http.healthCheckTimeoutMs);
        });
        const validation = provider.validateCredentials(creds).catch(
          () => ({ valid: false, enriched: {} }) as Awaited<ReturnType<typeof provider.validateCredentials>>,
        );
        try {
          const { valid } = await Promise.race([validation, timeout]);
          healthy = valid;
        } finally {
          clearTimeout(timer!);
        }
      } catch {
        healthy = false;
      }

      const checkedAt = await this.setCachedHealth(cacheKey, healthy);

      const displayName = providerName.charAt(0).toUpperCase() + providerName.slice(1);

      if (wasHealthy === true && !healthy) {
        log.info({ orgId, provider: providerName, transition: 'healthy→unhealthy' }, 'Integration health transition detected');
        const db = getDb();
        const transitionResult = await db.insert(integrationHealthTransitions).values({
          orgId,
          provider: providerName,
          fromHealthy: true,
          toHealthy: false,
          trigger: previousHealthOverride !== undefined ? 'manual' : 'automatic',
          notificationSent: false,
        }).returning({ id: integrationHealthTransitions.id })
          .catch((err) => {
            log.error({ error: String(err), orgId, provider: providerName }, 'Failed to write health transition log');
            return [] as { id: string }[];
          });
        const transitionId = transitionResult[0]?.id ?? null;

        void Promise.resolve().then(async () => {
          const affectedRuleCount = await this.countAffectedRules(orgId, providerName);
          await this.notificationsService.notify({
            orgId,
            category: 'integration_issues',
            title: `${displayName} disconnected`,
            body: `Your ${displayName} integration needs reconnection. ${affectedRuleCount} rule${affectedRuleCount !== 1 ? 's' : ''} affected.`,
            actionUrl: '/integrations',
            resourceType: 'integration',
            resourceId: `${orgId}:${providerName}`,
            severity: 'warning',
            recipients: await this.recipientResolver.resolve(orgId, 'integration_issues'),
            emailTemplateId: 'integration-issue',
            emailSubject: `${displayName} needs reconnection`,
            emailData: {
              providerName: displayName,
              reason: `Your ${displayName} access token has expired or been revoked. Rules depending on ${displayName} data will not execute until reconnected.`,
              affectedRuleCount,
              appUrl: appConfig.frontendUrl,
            },
            suppressionKey: `integration-issue:${orgId}:${providerName}`,
            suppressionWindowMs: 3_600_000,
          });
          if (transitionId) {
            await db.update(integrationHealthTransitions)
              .set({ notificationSent: true })
              .where(eq(integrationHealthTransitions.id, transitionId))
              .catch((err) => log.error({ error: String(err), orgId, provider: providerName }, 'Failed to mark transition notification sent'));
          }
        }).catch((error) => log.error({ error: String(error), orgId, provider: providerName }, 'Integration issue notification pipeline error'));
      } else if (wasHealthy === false && healthy) {
        log.info({ orgId, provider: providerName, transition: 'unhealthy→healthy' }, 'Integration health transition detected');
        const db = getDb();
        const transitionResult = await db.insert(integrationHealthTransitions).values({
          orgId,
          provider: providerName,
          fromHealthy: false,
          toHealthy: true,
          trigger: previousHealthOverride !== undefined ? 'manual' : 'automatic',
          notificationSent: false,
        }).returning({ id: integrationHealthTransitions.id })
          .catch((err) => {
            log.error({ error: String(err), orgId, provider: providerName }, 'Failed to write health transition log');
            return [] as { id: string }[];
          });
        const transitionId = transitionResult[0]?.id ?? null;

        void Promise.resolve().then(async () => {
          await this.notificationsService.notify({
            orgId,
            category: 'integration_issues',
            title: `${displayName} reconnected`,
            body: `Your ${displayName} integration is back online. All dependent rules will resume.`,
            actionUrl: '/integrations',
            resourceType: 'integration',
            resourceId: `${orgId}:${providerName}`,
            severity: 'success',
            recipients: await this.recipientResolver.resolve(orgId, 'integration_issues'),
            emailTemplateId: 'integration-restored',
            emailSubject: `${displayName} is back online`,
            emailData: {
              providerName: displayName,
              restoredAt: new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
              appUrl: appConfig.frontendUrl,
            },
            suppressionKey: `integration-restored:${orgId}:${providerName}`,
            suppressionWindowMs: 3_600_000,
          });
          if (transitionId) {
            await db.update(integrationHealthTransitions)
              .set({ notificationSent: true })
              .where(eq(integrationHealthTransitions.id, transitionId))
              .catch((err) => log.error({ error: String(err), orgId, provider: providerName }, 'Failed to mark transition notification sent'));
          }
        }).catch((error) => log.error({ error: String(error), orgId, provider: providerName }, 'Integration restored notification pipeline error'));
      }

      if ((wasHealthy === true && !healthy) || (wasHealthy === false && healthy)) {
        const currentKey = healthy
          ? `notif-sent:integration-restored:${orgId}:${providerName}`
          : `notif-sent:integration-issue:${orgId}:${providerName}`;
        await this.redis?.set(currentKey, Date.now().toString(), 'PX', 600_000).catch(() => void 0);

        const oppositeKey = healthy
          ? `notif-sent:integration-issue:${orgId}:${providerName}`
          : `notif-sent:integration-restored:${orgId}:${providerName}`;
        const recentOpposite = await this.redis?.call('GETDEL', oppositeKey) as string | null;
        const oppositeTs = recentOpposite ? parseInt(recentOpposite, 10) : NaN;
        if (!Number.isNaN(oppositeTs) && Date.now() - oppositeTs < 300_000) {
          void this.notificationsService.notify({
            orgId,
            category: 'integration_issues',
            title: `${displayName} is stable now`,
            body: 'The connection briefly dropped but reconnected automatically. No action needed.',
            actionUrl: '/integrations',
            resourceType: 'integration',
            resourceId: `flap-correction:${orgId}:${providerName}`,
            severity: 'info',
            recipients: await this.recipientResolver.resolve(orgId, 'integration_issues'),
          }).catch(err => log.error({ err, orgId }, 'Failed to send flap correction'));
        }
      }

      return { healthy, checkedAt };
    } catch (err) {
      log.error({ err, orgId, providerName }, 'Unexpected error in health check');
      return { healthy: false, checkedAt: Date.now() };
    }
  }

  private async getCachedHealth(cacheKey: string): Promise<{
    healthy: boolean;
    checkedAt: number;
    fresh: boolean;
  } | null> {
    if (this.redis) {
      try {
        const raw = await this.redis.get(`health:${cacheKey}`);
        if (raw) {
          const parsed = JSON.parse(raw) as { healthy: boolean; checkedAt: number };
          return { ...parsed, fresh: true };
        }
        return null;
      } catch {
        // Fall through to in-memory
      }
    }

    const cached = this.healthFallback.get(cacheKey);
    if (!cached) return null;

    const fresh = Date.now() - cached.checkedAt < HEALTH_CACHE_TTL_MS;
    return { healthy: cached.healthy, checkedAt: cached.checkedAt, fresh };
  }

  private async setCachedHealth(cacheKey: string, healthy: boolean): Promise<number> {
    const checkedAt = Date.now();

    if (this.redis) {
      try {
        const value = JSON.stringify({ healthy, checkedAt });
        await this.redis.set(`health:${cacheKey}`, value, 'PX', HEALTH_CACHE_TTL_MS);
        return checkedAt;
      } catch {
        // Fall through to in-memory
      }
    }

    this.healthFallback.set(cacheKey, { healthy, checkedAt });
    return checkedAt;
  }

  private async countAffectedRules(orgId: string, providerName: string): Promise<number> {
    const db = getDb();
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(rules)
      .where(
        and(
          eq(rules.orgId, orgId),
          sql`${rules.mode} != ${RULE_MODES.DISABLED}`,
          or(
            sql`${rules.conditionConfig}->>'provider' = ${providerName}`,
            sql`${rules.actionConfig}->>'provider' = ${providerName}`,
          ),
        ),
      );
    return count;
  }

  async getIntegrationHealth(orgId: string, provider: string): Promise<{ lastSuccessAt: string } | null> {
    if (!this.redis) return null;
    try {
      const raw = await this.redis.get(`integration:health:${orgId}:${provider}`);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  async recordIntegrationSuccess(orgId: string, provider: string, action: string) {
    if (!this.redis) return;
    try {
      await this.redis.set(
        `integration:health:${orgId}:${provider}`,
        JSON.stringify({ lastSuccessAt: new Date().toISOString(), action }),
        'EX', 86400,
      );
    } catch (err) {
      log.error({ err, orgId, provider }, 'Failed to record integration health in Redis');
    }
  }

  getChecks(providerName: string) {
    return this.getProvider(providerName).checks;
  }

  getActions(providerName: string) {
    return this.getProvider(providerName).actions;
  }

  async verifyConnection(orgId: string, providerName: string): Promise<{ verified: boolean; provider: string }> {
    const db = getDb();
    const [integration] = await db
      .select()
      .from(integrations)
      .where(and(eq(integrations.orgId, orgId), eq(integrations.provider, providerName)))
      .limit(1);

    if (!integration) {
      throw new AppException({ code: 'NOT_FOUND', message: `Integration ${providerName} not connected`, status: HttpStatus.NOT_FOUND, recoverable: false });
    }

    const creds = decryptCredentials(integration.credentials as string);

    const verifyUrl = PROVIDER_VERIFY_URLS[providerName];
    if (verifyUrl) {
      const token = creds.token as string;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), appConfig.http.defaultTimeoutMs);
      try {
        const res = await fetch(verifyUrl, {
          headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'TinyOps' },
          signal: controller.signal,
        });
        if (!res.ok) throw new AppException({ code: 'VALIDATION_FAILED', message: `${providerName} token is no longer valid`, status: HttpStatus.UNAUTHORIZED });
      } catch (e) {
        if (e instanceof AppException) throw e;
        throw new AppException({ code: 'SERVICE_UNAVAILABLE', message: `Could not reach ${providerName} to verify credentials`, status: HttpStatus.SERVICE_UNAVAILABLE });
      } finally {
        clearTimeout(timeout);
      }
    }

    return { verified: true, provider: providerName };
  }

  async getDependencyCount(orgId: string, providerId: string): Promise<{ rules: number; schedules: number }> {
    const db = getDb();

    const dependentRules = await db
      .select({ id: rules.id, scheduleGuard: rules.scheduleGuard })
      .from(rules)
      .where(
        and(
          eq(rules.orgId, orgId),
          or(
            sql`${rules.conditionConfig}->>'provider' = ${providerId}`,
            sql`${rules.actionConfig}->>'provider' = ${providerId}`,
          ),
        ),
      )
      .limit(1000);

    const rulesCount = dependentRules.length;
    const schedulesCount = dependentRules.filter((r) => r.scheduleGuard != null).length;

    return { rules: rulesCount, schedules: schedulesCount };
  }

  async getDependencyDetails(
    orgId: string,
    providerId: string,
  ): Promise<{
    rules: { id: string; name: string; mode: string; hasSchedule: boolean }[];
    schedules: number;
  }> {
    const db = getDb();

    const dependentRules = await db
      .select({
        id: rules.id,
        name: rules.name,
        mode: rules.mode,
        scheduleGuard: rules.scheduleGuard,
      })
      .from(rules)
      .where(
        and(
          eq(rules.orgId, orgId),
          or(
            sql`${rules.conditionConfig}->>'provider' = ${providerId}`,
            sql`${rules.actionConfig}->>'provider' = ${providerId}`,
          ),
        ),
      )
      .limit(1000);

    const schedulesCount = dependentRules.filter(
      (r) => r.scheduleGuard != null,
    ).length;

    return {
      rules: dependentRules.map((r) => ({
        id: r.id,
        name: r.name,
        mode: r.mode ?? 'live',
        hasSchedule: r.scheduleGuard != null,
      })),
      schedules: schedulesCount,
    };
  }

  async getHealthOverview(orgId: string): Promise<{
    overall: 'healthy' | 'degraded' | 'critical' | 'unknown';
    integrations: Array<{ provider: string; healthy: boolean | null; lastCheckedAt: number | null }>;
    recentIncidents: Array<{ provider: string; fromHealthy: boolean; toHealthy: boolean; createdAt: Date; trigger: string }>;
    uptimePercent30d: number;
    perProviderUptime: Record<string, number>;
  }> {
    const db = getDb();

    const connected = await db
      .select({ provider: integrations.provider })
      .from(integrations)
      .where(and(eq(integrations.orgId, orgId), eq(integrations.status, 'active')))
      .limit(20);

    const integrationStatuses = await Promise.all(
      connected.map(async ({ provider }) => {
        const cached = await this.getCachedHealth(`${orgId}:${provider}`);
        return { provider, healthy: cached?.healthy ?? null, lastCheckedAt: cached?.checkedAt ?? null };
      }),
    );

    const thirtyDaysAgo = new Date(Date.now() - 30 * TIME_MS.ONE_DAY);
    const recentIncidents = await db
      .select({
        provider: integrationHealthTransitions.provider,
        fromHealthy: integrationHealthTransitions.fromHealthy,
        toHealthy: integrationHealthTransitions.toHealthy,
        createdAt: integrationHealthTransitions.createdAt,
        trigger: integrationHealthTransitions.trigger,
      })
      .from(integrationHealthTransitions)
      .where(and(
        eq(integrationHealthTransitions.orgId, orgId),
        gte(integrationHealthTransitions.createdAt, thirtyDaysAgo),
      ))
      .orderBy(desc(integrationHealthTransitions.createdAt))
      .limit(50);

    // Separate uncapped query for uptime calculation (distinct from display query above)
    const uptimeTransitions = await db
      .select({
        provider: integrationHealthTransitions.provider,
        toHealthy: integrationHealthTransitions.toHealthy,
        createdAt: integrationHealthTransitions.createdAt,
      })
      .from(integrationHealthTransitions)
      .where(and(
        eq(integrationHealthTransitions.orgId, orgId),
        gte(integrationHealthTransitions.createdAt, thirtyDaysAgo),
      ))
      .orderBy(integrationHealthTransitions.createdAt)
      .limit(500);

    const totalMinutes = 30 * 24 * 60;
    const unhealthyTransitions = uptimeTransitions.filter(t => !t.toHealthy);
    const recoveryTransitions = uptimeTransitions
      .filter(t => t.toHealthy)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

    // Build raw downtime intervals (provider-agnostic for overlap merging)
    const intervals: Array<{ start: number; end: number }> = [];
    for (const incident of unhealthyTransitions) {
      const recovery = recoveryTransitions.find(r =>
        r.provider === incident.provider && r.createdAt.getTime() > incident.createdAt.getTime()
      );
      intervals.push({
        start: incident.createdAt.getTime(),
        end: recovery ? recovery.createdAt.getTime() : Date.now(),
      });
    }

    // Merge overlapping intervals
    intervals.sort((a, b) => a.start - b.start);
    const merged: Array<{ start: number; end: number }> = [];
    for (const interval of intervals) {
      const last = merged[merged.length - 1];
      if (last && interval.start <= last.end) {
        last.end = Math.max(last.end, interval.end);
      } else {
        merged.push({ ...interval });
      }
    }

    const unhealthyMinutes = merged.reduce((sum, i) => sum + (i.end - i.start) / 60000, 0);
    const uptimePercent30d = Math.max(0, Math.min(100, ((totalMinutes - unhealthyMinutes) / totalMinutes) * 100));

    // Pre-index recoveries by provider for O(1) lookup per provider
    const recoveryByProvider = new Map<string, Array<{ createdAt: Date }>>();
    for (const r of recoveryTransitions) {
      const key = r.provider;
      if (!recoveryByProvider.has(key)) recoveryByProvider.set(key, []);
      recoveryByProvider.get(key)!.push(r);
    }

    // Per-provider uptime (no cross-provider merging needed)
    const perProviderUptime: Record<string, number> = {};
    for (const { provider } of connected) {
      const providerIncidents = unhealthyTransitions.filter(t => t.provider === provider);
      const providerRecoveries = recoveryByProvider.get(provider) ?? [];
      let providerDownMinutes = 0;
      for (const incident of providerIncidents) {
        const recovery = providerRecoveries.find(r =>
          r.createdAt.getTime() > incident.createdAt.getTime()
        );
        const downEnd = recovery ? recovery.createdAt.getTime() : Date.now();
        providerDownMinutes += (downEnd - incident.createdAt.getTime()) / 60000;
      }
      perProviderUptime[provider] = Math.max(0, Math.min(100, ((totalMinutes - providerDownMinutes) / totalMinutes) * 100));
    }

    const unhealthyCount = integrationStatuses.filter(i => i.healthy === false).length;
    const unknownCount = integrationStatuses.filter(i => i.healthy === null).length;
    const overall = unhealthyCount >= 2
      ? 'critical'
      : unhealthyCount === 1
        ? 'degraded'
        : unknownCount > 0 && unhealthyCount === 0
          ? 'unknown'
          : 'healthy';

    return { overall, integrations: integrationStatuses, recentIncidents, uptimePercent30d, perProviderUptime };
  }

  private async enforceIntegrationTier(orgId: string, providerName: string) {
    if (getIntegrationTier(providerName) !== 'premium') return;

    const db = getDb();
    const [org] = await db.select({ plan: organizations.plan }).from(organizations).where(eq(organizations.id, orgId)).limit(1);
    const plan = (org?.plan ?? 'free') as PlanType;

    if (plan === 'free') {
      throw new AppException({
        code: 'PLAN_LIMIT_EXCEEDED',
        message: `${providerName} requires a Pro plan or higher.`,
        status: HttpStatus.FORBIDDEN,
        details: {
          resource: 'integrations',
          reason: 'premium_integration',
          provider: providerName,
          availableOn: ['pro', 'team', 'business'],
        },
      });
    }
  }

  private async enforceIntegrationLimit(orgId: string) {
    const db = getDb();
    const [org] = await db.select({ plan: organizations.plan }).from(organizations).where(eq(organizations.id, orgId)).limit(1);
    const plan = (org?.plan ?? 'free') as PlanType;
    const limit = PLAN_LIMITS[plan].integrations;
    if (limit === -1) return;

    const [{ integrationCount }] = await db
      .select({ integrationCount: sql<number>`count(*)::int` })
      .from(integrations)
      .where(eq(integrations.orgId, orgId));
    if (integrationCount >= limit) {
      throw new AppException({
        code: 'PLAN_LIMIT_EXCEEDED',
        message: `You've reached the ${limit}-integration limit on the ${plan} plan. Upgrade to connect more services.`,
        status: HttpStatus.FORBIDDEN,
        details: { resource: 'integration' },
      });
    }
  }

  async getHealthTransitions(orgId: string, provider: string, limit: number) {
    const db = getDb();
    return db
      .select()
      .from(integrationHealthTransitions)
      .where(
        and(
          eq(integrationHealthTransitions.orgId, orgId),
          eq(integrationHealthTransitions.provider, provider),
        ),
      )
      .orderBy(desc(integrationHealthTransitions.createdAt))
      .limit(limit);
  }

  async getHealthTimeline(orgId: string, provider: string, days: number) {
    const db = getDb();
    const since = new Date(Date.now() - days * 24 * 3_600_000);

    const transitions = await db
      .select({
        toHealthy: integrationHealthTransitions.toHealthy,
        createdAt: integrationHealthTransitions.createdAt,
      })
      .from(integrationHealthTransitions)
      .where(and(
        eq(integrationHealthTransitions.orgId, orgId),
        eq(integrationHealthTransitions.provider, provider),
        gte(integrationHealthTransitions.createdAt, since),
      ))
      .orderBy(integrationHealthTransitions.createdAt)
      .limit(1000);

    const [priorTransition] = await db
      .select({ toHealthy: integrationHealthTransitions.toHealthy })
      .from(integrationHealthTransitions)
      .where(and(
        eq(integrationHealthTransitions.orgId, orgId),
        eq(integrationHealthTransitions.provider, provider),
        lt(integrationHealthTransitions.createdAt, since),
      ))
      .orderBy(desc(integrationHealthTransitions.createdAt))
      .limit(1);

    const segmentDuration = 4 * 3_600_000;
    const segmentCount = Math.ceil((days * 24 * 3_600_000) / segmentDuration);
    let initialState: 'healthy' | 'degraded' | 'unknown' = priorTransition
      ? (priorTransition.toHealthy ? 'healthy' : 'degraded')
      : 'unknown';

    if (initialState === 'unknown' && transitions.length === 0) {
      const cacheKey = `${orgId}:${provider}`;
      const cached = await this.getCachedHealth(cacheKey);
      if (cached) {
        initialState = cached.healthy ? 'healthy' : 'degraded';
      }
    }

    const segments: Array<'healthy' | 'degraded' | 'unknown'> = Array(segmentCount).fill(initialState);

    for (const t of transitions) {
      const idx = Math.floor((new Date(t.createdAt!).getTime() - since.getTime()) / segmentDuration);
      if (idx >= 0 && idx < segmentCount) {
        segments[idx] = t.toHealthy ? 'healthy' : 'degraded';
      }
    }

    for (let i = 1; i < segmentCount; i++) {
      if (segments[i] === initialState && segments[i - 1] !== initialState && segments[i - 1] !== 'unknown') {
        segments[i] = segments[i - 1];
      }
    }

    const healthyCount = segments.filter(s => s === 'healthy').length;
    const knownCount = segments.filter(s => s !== 'unknown').length;
    const uptimePercent = knownCount > 0 ? Math.round(healthyCount / knownCount * 1000) / 10 : 100;

    const unhealthyOnly = transitions.filter(t => !t.toHealthy);
    const recoveryOnly = transitions.filter(t => t.toHealthy);
    return {
      segments,
      uptimePercent,
      lastIncidentAt: unhealthyOnly.at(-1)?.createdAt ?? null,
      lastRecoveryAt: recoveryOnly.at(-1)?.createdAt ?? null,
    };
  }
}
