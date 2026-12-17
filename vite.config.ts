import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  build: { chunkSizeWarningLimit: 2500, target: 'es2022' },
  test: {
    include: ['tests/sim/**/*.test.ts'],
    testTimeout: 120_000,
  },
});
