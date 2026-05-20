type CleanupFn = () => void | Promise<void>;

const cleanupHandlers: CleanupFn[] = [];
let isShuttingDown = false;

export function onShutdown(fn: CleanupFn): void {
  cleanupHandlers.push(fn);
}

export function isInterrupted(): boolean {
  return isShuttingDown;
}

export function installSignalHandlers(): void {
  const shutdown = async (signal: string) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`\n${signal} received — saving progress...`);
    for (const fn of cleanupHandlers) {
      try {
        await fn();
      } catch (err) {
        console.error(`  Cleanup handler failed: ${(err as Error).message}`);
      }
    }
    await new Promise<void>((resolve) => {
      if (process.stdout.write("")) {
        resolve();
      } else {
        process.stdout.once("drain", resolve);
      }
    });
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}
