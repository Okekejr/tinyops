import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  test: {
    passWithNoTests: true,
    env: {
      SKIP_ENV_VALIDATION: 'true',
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
});
