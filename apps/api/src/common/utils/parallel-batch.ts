import pLimit from 'p-limit';

export interface BatchResult<T> {
  completed: T[];
  failed: Array<{ item: unknown; error: string }>;
  abortedByDeadline: number;
  totalProcessed: number;
  totalSkipped: number;
}

export interface ParallelBatchOptions<TItem, TResult> {
  items: TItem[];
  concurrency: number;
  deadlineMs: number;
  operation: (item: TItem) => Promise<TResult>;
  label?: string;
}

export async function parallelBatch<TItem, TResult>(
  opts: ParallelBatchOptions<TItem, TResult>,
): Promise<BatchResult<TResult>> {
  const { items, concurrency, deadlineMs, operation } = opts;
  const limit = pLimit(concurrency);
  const deadline = Date.now() + deadlineMs;

  const completed: TResult[] = [];
  const failed: Array<{ item: unknown; error: string }> = [];
  let abortedByDeadline = 0;

  const tasks = items.map((item) =>
    limit(async () => {
      if (Date.now() > deadline) {
        abortedByDeadline++;
        return;
      }
      try {
        const result = await operation(item);
        completed.push(result);
      } catch (err) {
        failed.push({ item, error: err instanceof Error ? err.message : String(err) });
      }
    }),
  );

  await Promise.allSettled(tasks);

  return {
    completed,
    failed,
    abortedByDeadline,
    totalProcessed: completed.length + failed.length,
    totalSkipped: abortedByDeadline,
  };
}
