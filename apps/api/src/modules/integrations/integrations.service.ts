import { Injectable, BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { getDb, integrations, rules, organizations } from '@tinyops/db';
import { eq, and, or, sql, inArray } from 'drizzle-orm';
import { PLAN_LIMITS, type Provider, type PlanType } from '@tinyops/shared';
import { encryptCredentials, decryptCredentials } from './credential-encryption';
import { BaseProvider } from './base.provider';
import { GitHubProvider } from './providers/github.provider';
import { VercelProvider } from './providers/vercel.provider';
import { SupabaseProvider } from './providers/supabase.provider';
import { SlackProvider } from './providers/slack.provider';
import { EmailProvider } from './providers/email.provider';

@Injectable()
export class IntegrationsService {
  private providers: Map<string, BaseProvider> = new Map();

  constructor() {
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
    if (!provider) throw new BadRequestException(`Unknown provider: ${name}`);
    return provider;
  }

  async connect(orgId: string, providerName: string, credentials: Record<string, unknown>) {
    const provider = this.getProvider(providerName);
    const valid = await provider.validateCredentials(credentials);
    if (!valid) throw new BadRequestException('Invalid credentials');

    const encrypted = encryptCredentials(credentials);
    const db = getDb();

    const existing = await db
      .select()
      .from(integrations)
      .where(and(eq(integrations.orgId, orgId), eq(integrations.provider, providerName)))
      .limit(1);

    if (existing.length === 0) {
      await this.enforceIntegrationLimit(orgId);
    }

    if (existing.length > 0) {
      const [updated] = await db
        .update(integrations)
        .set({ credentials: encrypted, status: 'active', updatedAt: new Date() })
        .where(eq(integrations.id, existing[0].id))
        .returning();
      return updated;
    }

    const [created] = await db
      .insert(integrations)
      .values({
        orgId,
        provider: providerName,
        credentials: encrypted,
        status: 'active',
      })
      .returning();
    return created;
  }

  async disconnect(orgId: string, providerName: string) {
    const db = getDb();
    const [integration] = await db
      .select()
      .from(integrations)
      .where(and(eq(integrations.orgId, orgId), eq(integrations.provider, providerName)))
      .limit(1);

    if (!integration) throw new NotFoundException(`Integration ${providerName} not found`);

    const dependentRules = await db
      .select()
      .from(rules)
      .where(
        and(
          eq(rules.orgId, orgId),
          eq(rules.enabled, true),
          or(
            sql`${rules.conditionConfig}->>'provider' = ${providerName}`,
            sql`${rules.actionConfig}->>'provider' = ${providerName}`,
          ),
        ),
      );

    if (dependentRules.length > 0) {
      const ruleIds = dependentRules.map((r) => r.id);
      await db
        .update(rules)
        .set({ enabled: false, updatedAt: new Date() })
        .where(inArray(rules.id, ruleIds));
    }

    await db.delete(integrations).where(eq(integrations.id, integration.id));

    return {
      disconnected: true,
      disabledRules: dependentRules.map((r) => ({ id: r.id, name: r.name })),
    };
  }

  async listByOrg(orgId: string) {
    const db = getDb();
    const connected = await db
      .select({
        id: integrations.id,
        provider: integrations.provider,
        status: integrations.status,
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

    if (!integration) throw new NotFoundException(`Integration ${providerName} not connected`);
    return decryptCredentials(integration.credentials as string);
  }

  async fetchData(orgId: string, provider: string, check: string): Promise<unknown> {
    const creds = await this.getCredentials(orgId, provider);
    return this.getProvider(provider).fetchData(creds, check);
  }

  async executeAction(
    orgId: string,
    provider: string,
    method: string,
    params: Record<string, unknown>,
  ) {
    const creds = await this.getCredentials(orgId, provider);
    return this.getProvider(provider).executeAction(creds, method, params);
  }

  getChecks(providerName: string) {
    return this.getProvider(providerName).checks;
  }

  getActions(providerName: string) {
    return this.getProvider(providerName).actions;
  }

  private async enforceIntegrationLimit(orgId: string) {
    const db = getDb();
    const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
    const plan = (org?.plan ?? 'free') as PlanType;
    const limit = PLAN_LIMITS[plan].integrations;
    if (limit === -1) return;

    const connected = await db.select().from(integrations).where(eq(integrations.orgId, orgId));
    if (connected.length >= limit) {
      throw new ForbiddenException(
        `You've reached the ${limit}-integration limit on the ${plan} plan. Upgrade to connect more services.`,
      );
    }
  }
}
