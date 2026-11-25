import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.js'],
    // The app logs as it runs; show that output only for tests that fail.
    silent: 'passed-only',
    testTimeout: 60000,
    hookTimeout: 60000,
  },
})
