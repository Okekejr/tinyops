import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { getDb, dataExports } from '@tinyops/db';
import { eq, and, lt, inArray, sql } from 'drizzle-orm';
import { StorageService } from '../../common/services/storage.service';
import { logger as rootLogger } from '../../common/logger';

const log = rootLogger.child({ service: 'ExportExpiryService' });

@Injectable()
export class ExportExpiryService {
  constructor(private readonly storage: StorageService) {}

  @Cron('0 * * * *')
  async handleExportExpiry() {
    const db = getDb();

    // Mark expired exports (ready but past expiry)
    const expired = await db
      .update(dataExports)
      .set({ status: 'expired' })
      .where(
        and(
          lt(dataExports.expiresAt, sql`now()`),
          eq(dataExports.status, 'ready'),
        ),
      )
      .returning({ id: dataExports.id, fileKey: dataExports.fileKey });

    // Mark stuck exports (pending/processing for over 60 minutes)
    const stuck = await db
      .update(dataExports)
      .set({ status: 'failed', error: 'Export processing timed out' })
      .where(
        and(
          inArray(dataExports.status, ['pending', 'processing']),
          lt(dataExports.createdAt, sql`now() - interval '60 minutes'`),
        ),
      )
      .returning({ id: dataExports.id, fileKey: dataExports.fileKey });

    // Delete R2 files for expired/stuck exports
    const toClean = [...expired, ...stuck];
    for (const record of toClean) {
      if (record.fileKey) {
        try {
          await this.storage.deleteObject(record.fileKey);
          log.info({ exportId: record.id }, 'Deleted expired/stuck export file');
        } catch (err) {
          log.error({ exportId: record.id, err }, 'Failed to delete export file');
        }
      }
    }

    if (toClean.length > 0) {
      log.info(
        { expired: expired.length, stuck: stuck.length },
        'Export expiry cron completed',
      );
    }
  }
}
