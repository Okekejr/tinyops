import pLimit from 'p-limit';
import { logger } from '../logger';

const log = logger.child({ util: 'github-batch' });

export interface GitHubBatchOptions<TItem> {
  items: TItem[];
  concurrency: number;
  deadlineMs: number;
  operation: (item: TItem) => Promise<void>;
  label?: string;
}

export interface GitHubBatchResult {
  posted: number;
  failed: number;
  rateLimited: number;
  abortedByDeadline: number;
}

export async function githubBatch<TItem>(
  opts: GitHubBatchOptions<TItem>,
): Promise<GitHubBatchResult> {
  const { items, concurrency, deadlineMs, operation, label } = opts;
  const limit = pLimit(concurrency);
  const deadline = Date.now() + deadlineMs;

  let posted = 0;
  let failed = 0;
  let rateLimited = 0;
  let abortedByDeadline = 0;
  let backoffMs = 0;

  const tasks = items.map((item) =>
    limit(async () => {
      if (Date.now() > deadline) {
        abortedByDeadline++;
        return;
      }
      if (backoffMs > 0) {
        await new Promise((r) => setTimeout(r, backoffMs));
      }
      try {
        await operation(item);
        posted++;
        backoffMs = Math.max(0, backoffMs - 500);
      } catch (err: unknown) {
        const status = (err as { status?: number })?.status;
        if (status === 429 || status === 403) {
          rateLimited++;
          backoffMs = Math.min(backoffMs + 2000, 10_000);
          log.warn({ label, backoffMs }, 'GitHub rate limit hit, backing off');
        } else {
          failed++;
        }
      }
    }),
  );

  await Promise.allSettled(tasks);

  return { posted, failed, rateLimited, abortedByDeadline };
}
