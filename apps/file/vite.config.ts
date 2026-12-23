import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { host: '127.0.0.1', port: 5177, strictPort: true, watch: { ignored: ['**/src-tauri/**', '**/data/**'] } },
  // WebView2는 항상 최신 Chromium이다. 큰 묶음은 뷰어별로 이미 나뉘어 있다.
  build: { target: 'esnext', chunkSizeWarningLimit: 1500 },
  worker: { format: 'es' },
  test: { include: ['tests/unit/**/*.test.ts'] },
})
