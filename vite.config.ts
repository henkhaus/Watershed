import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  test: {
    include: ['tests/sim/**/*.test.ts'],
    testTimeout: 120_000,
  },
});
