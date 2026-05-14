import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { getDb, dataExports } from '@tinyops/db';
import { eq, and, lt, inArray, sql } from 'drizzle-orm';
import { EXPORT_STATUS } from '@tinyops/shared';
import { StorageService } from '../../common/services/storage.service';
import { logger as rootLogger } from '../../common/logger';
import { CRON_PATTERNS } from '../../common/queue-config';
import { parallelBatch } from '../../common/utils/parallel-batch';
import { appConfig } from '../../common/app-config';

const log = rootLogger.child({ service: 'ExportExpiryService' });

@Injectable()
export class ExportExpiryService {
  constructor(private readonly storage: StorageService) {}

  @Cron(CRON_PATTERNS.EXPORT_EXPIRY)
  async handleExportExpiry() {
    const db = getDb();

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

    const toClean = [...expired, ...stuck].filter((r) => r.fileKey);
    if (toClean.length === 0) return;

    const result = await parallelBatch({
      items: toClean,
      concurrency: appConfig.concurrency.r2Deletion,
      deadlineMs: appConfig.deadlines.exportExpiryMs,
      label: 'exportExpiry',
      operation: async (record) => {
        await this.storage.deleteObject(record.fileKey!);
        log.info({ exportId: record.id }, 'Deleted expired/stuck export file');
        return record.id;
      },
    });

    if (result.failed.length > 0) {
      log.error(
        { failedCount: result.failed.length, errors: result.failed.slice(0, 5) },
        'Some export files failed to delete',
      );
    }

    log.info(
      { expired: expired.length, stuck: stuck.length, deleted: result.completed.length, failed: result.failed.length },
      'Export expiry cron completed',
    );
  }
}
