import { Injectable } from '@nestjs/common';
import { getDb, packSettings } from '@tinyops/db';
import { eq, and } from 'drizzle-orm';

export interface DeploySafetyConfig {
  healthUrl?: string;
  vercelProject?: string;
  delayMinutes?: number;
  deployBranch?: string;
  slackChannel?: string;
}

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

  async updateConfig(orgId: string, packId: string, config: Record<string, unknown>): Promise<void> {
    const db = getDb();
    await db
      .insert(packSettings)
      .values({ orgId, packId, config })
      .onConflictDoUpdate({
        target: [packSettings.orgId, packSettings.packId],
        set: { config, updatedAt: new Date() },
      });
  }
}
