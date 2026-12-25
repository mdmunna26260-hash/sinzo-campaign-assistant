import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    globalSetup: './tests/support/global-setup.ts',
    setupFiles: './tests/support/env.ts',
    // The database tests share one test database, so files run one at a time.
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
