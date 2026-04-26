import { Worker, type ConnectionOptions } from 'bullmq';
import type { ExecutorService, StoredRule } from '../modules/engine/executor.service';

export function createRuleExecutorWorker(
  connection: ConnectionOptions,
  executorService: ExecutorService,
  findRule: (id: string) => Promise<StoredRule | null>,
) {
  const worker = new Worker(
    'rules',
    async (job) => {
      const { ruleId, triggerData } = job.data;
      const rule = await findRule(ruleId);
      if (!rule) return;
      await executorService.executeRule(rule, triggerData);
    },
    {
      connection,
      concurrency: 10,
      limiter: { max: 100, duration: 60_000 },
    },
  );

  worker.on('failed', (job, err) => {
    console.error(`Rule execution job ${job?.id} failed:`, err.message);
  });

  return worker;
}
