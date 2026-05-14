export const logger = {
  error(message: string, context?: Record<string, unknown>) {
    console.error(`[TinyOps] ${message}`, context ?? '');
  },
  warn(message: string, context?: Record<string, unknown>) {
    console.warn(`[TinyOps] ${message}`, context ?? '');
  },
};
