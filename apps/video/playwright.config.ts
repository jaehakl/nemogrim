import { defineConfig } from '@playwright/test'

export default defineConfig({ testDir: 'tests/e2e', timeout: 90_000, workers: 3, fullyParallel: false, reporter: 'list', outputDir: 'test-results' })
