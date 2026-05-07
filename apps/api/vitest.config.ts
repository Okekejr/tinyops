import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    hookTimeout: 30_000,
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: [
        'src/**/*.service.ts',
        'src/**/*.controller.ts',
        'src/**/*.guard.ts',
        'src/**/*.processor.ts',
        'src/**/*.interceptor.ts',
        'src/**/*.middleware.ts',
      ],
      exclude: ['src/**/*.test.ts', 'src/test/**'],
      thresholds: {
        lines: 55,
      },
    },
  },
});
