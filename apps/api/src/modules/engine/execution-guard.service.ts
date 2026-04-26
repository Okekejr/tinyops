import { Injectable } from '@nestjs/common';

export class TimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TimeoutError';
  }
}

export interface ExecutionGuardOptions {
  timeoutMs?: number;
}

@Injectable()
export class ExecutionGuardService {
  async execute<T>(
    fn: () => Promise<T>,
    options: ExecutionGuardOptions = {},
  ): Promise<T> {
    const timeout = options.timeoutMs ?? 30_000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);

    try {
      return await Promise.race([
        fn(),
        new Promise<never>((_, reject) => {
          controller.signal.addEventListener('abort', () =>
            reject(new TimeoutError(`Rule execution exceeded ${timeout}ms`)),
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
}
