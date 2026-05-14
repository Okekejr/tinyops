import { Injectable } from '@nestjs/common';
import { eq, and, desc } from 'drizzle-orm';
import { getDb, scanSnapshots } from '@tinyops/db';

@Injectable()
export class ScanSnapshotService {
  async recordSnapshot(orgId: string, provider: string, metric: string, value: Record<string, unknown> | number | string): Promise<void> {
    const db = getDb();
    await db.insert(scanSnapshots).values({
      orgId,
      provider,
      metric,
      value,
    });
  }

  async getPreviousSnapshot(orgId: string, provider: string, metric: string): Promise<{ value: Record<string, unknown> | number | string; scannedAt: Date } | null> {
    const db = getDb();
    const [row] = await db
      .select({ value: scanSnapshots.value, scannedAt: scanSnapshots.scannedAt })
      .from(scanSnapshots)
      .where(
        and(
          eq(scanSnapshots.orgId, orgId),
          eq(scanSnapshots.provider, provider),
          eq(scanSnapshots.metric, metric),
        ),
      )
      .orderBy(desc(scanSnapshots.scannedAt))
      .limit(1)
      .offset(1);

    return row ?? null;
  }

  async cleanOldSnapshots(orgId: string, provider: string, metric: string, keepCount = 10): Promise<void> {
    const db = getDb();
    const maxDelete = 500;
    const rows = await db
      .select({ id: scanSnapshots.id })
      .from(scanSnapshots)
      .where(
        and(
          eq(scanSnapshots.orgId, orgId),
          eq(scanSnapshots.provider, provider),
          eq(scanSnapshots.metric, metric),
        ),
      )
      .orderBy(desc(scanSnapshots.scannedAt))
      .limit(keepCount + maxDelete);

    if (rows.length <= keepCount) return;

    const toDelete = rows.slice(keepCount).map((r) => r.id);
    const { inArray } = await import('drizzle-orm');
    await db.delete(scanSnapshots).where(inArray(scanSnapshots.id, toDelete));
  }
}
