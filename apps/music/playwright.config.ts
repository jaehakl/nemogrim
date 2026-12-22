import { defineConfig } from '@playwright/test'

export default defineConfig({ testDir: 'tests/e2e', timeout: 40_000, workers: 2, use: { actionTimeout: 5_000 }, fullyParallel: false, reporter: 'list', outputDir: 'test-results' })
