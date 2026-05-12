import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { getDb, dataExports } from '@tinyops/db';
import { eq, and, lt, inArray, sql } from 'drizzle-orm';
import { EXPORT_STATUS } from '@tinyops/shared';
import { StorageService } from '../../common/services/storage.service';
import { logger as rootLogger } from '../../common/logger';
import { CRON_PATTERNS } from '../../common/queue-config';

const log = rootLogger.child({ service: 'ExportExpiryService' });

@Injectable()
export class ExportExpiryService {
  constructor(private readonly storage: StorageService) {}

  @Cron(CRON_PATTERNS.EXPORT_EXPIRY)
  async handleExportExpiry() {
    const db = getDb();

    // Mark expired exports (ready but past expiry)
    const expired = await db
      .update(dataExports)
      .set({ status: EXPORT_STATUS.EXPIRED })
      .where(
        and(
          lt(dataExports.expiresAt, sql`now()`),
          eq(dataExports.status, EXPORT_STATUS.READY),
        ),
      )
      .returning({ id: dataExports.id, fileKey: dataExports.fileKey });

    // Mark stuck exports (pending/processing for over 60 minutes)
    const stuck = await db
      .update(dataExports)
      .set({ status: EXPORT_STATUS.FAILED, error: 'Export processing timed out' })
      .where(
        and(
          inArray(dataExports.status, [EXPORT_STATUS.PENDING, EXPORT_STATUS.PROCESSING]),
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
