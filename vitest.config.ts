import { defineConfig } from 'vitest/config'

// Separate from vite.config.ts: the tests run in Node and don't need its browser polyfills
export default defineConfig({
  test: { include: ['tests/**/*.test.ts'] },
})
