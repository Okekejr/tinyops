import { Queue, Worker, type ConnectionOptions } from 'bullmq';
import { getDb, organizations } from '@tinyops/db';
import { isNotNull } from 'drizzle-orm';
import { StorageService } from '../common/services/storage.service';
import { logger as rootLogger } from '../common/logger';
import { QUEUE_NAMES, CRON_PATTERNS } from '../common/queue-config';

const log = rootLogger.child({ service: 'AvatarCleanupWorker' });

export async function createAvatarCleanup(
  connection: ConnectionOptions,
) {
  const storage = new StorageService();
  if (!storage.isConfigured()) {
    log.info('Storage not configured, skipping avatar cleanup worker');
    return null;
  }

  const cleanupQueue = new Queue(QUEUE_NAMES.AVATAR_CLEANUP, { connection });

  await cleanupQueue.add('orphan-check', {}, {
    repeat: { every: CRON_PATTERNS.AVATAR_CLEANUP_INTERVAL_MS },
  });

  const worker = new Worker(
    QUEUE_NAMES.AVATAR_CLEANUP,
    async () => {
      const allKeys = await storage.listObjects('avatars/');
      if (allKeys.length === 0) return;

      const db = getDb();
      const rows = await db
        .select({ avatarUrl: organizations.avatarUrl })
        .from(organizations)
        .where(isNotNull(organizations.avatarUrl));

      const referencedKeys = new Set<string>();
      for (const row of rows) {
        if (row.avatarUrl) {
          const key = storage.extractKeyFromUrl(row.avatarUrl);
          if (key) referencedKeys.add(key);
        }
      }

      let deleted = 0;
      for (const key of allKeys) {
        if (!referencedKeys.has(key)) {
          await storage.deleteObject(key);
          deleted++;
        }
      }

      if (deleted > 0) {
        log.info({ deleted, total: allKeys.length }, 'Cleaned up orphaned avatar objects');
      }
    },
    { connection },
  );

  worker.on('failed', (job, err) => {
    log.error({ jobId: job?.id, err }, 'Avatar cleanup job failed');
  });

  return { queue: cleanupQueue, worker };
}
