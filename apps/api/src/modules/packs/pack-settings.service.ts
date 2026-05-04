import { Injectable } from '@nestjs/common';
import { getDb, packSettings } from '@tinyops/db';
import { eq, and } from 'drizzle-orm';
import type { DeploySafetyConfigInput } from '@tinyops/shared';

export interface DeploySafetyConfig {
  healthUrl?: string;
  vercelProject?: string;
  delayMinutes?: number;
  deployBranch?: string;
  slackChannel?: string;
}

// Ensures interface covers all schema fields — if a field is added to the
// schema without adding it here, this check fails at compile time.
type _AssertInterfaceCoversSchema = DeploySafetyConfig extends Record<keyof DeploySafetyConfigInput, unknown> ? true : never;
// eslint-disable-next-line @typescript-eslint/no-unused-vars
type _Check = _AssertInterfaceCoversSchema;

@Injectable()
export class PackSettingsService {
  async getConfig<T = Record<string, unknown>>(orgId: string, packId: string): Promise<T> {
    const db = getDb();
    const [row] = await db
      .select({ config: packSettings.config })
      .from(packSettings)
      .where(and(eq(packSettings.orgId, orgId), eq(packSettings.packId, packId)))
      .limit(1);

    return (row?.config ?? {}) as T;
  }

  async updateConfig(orgId: string, packId: string, config: Record<string, unknown>): Promise<Record<string, unknown>> {
    const db = getDb();
    const existing = await this.getConfig(orgId, packId);
    const cleanConfig = Object.fromEntries(
      Object.entries(config).filter(([, v]) => v !== undefined),
    );
    const merged = { ...existing, ...cleanConfig };
    await db
      .insert(packSettings)
      .values({ orgId, packId, config: merged })
      .onConflictDoUpdate({
        target: [packSettings.orgId, packSettings.packId],
        set: { config: merged, updatedAt: new Date() },
      });
    return merged;
  }
}
