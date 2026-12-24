import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

const shared = resolve(import.meta.dirname, 'src/shared')

/** 배포 화면에는 엄격한 CSP를 넣는다. 개발 서버는 HMR용 인라인 스크립트가 필요해 제외한다. */
const contentSecurityPolicy = {
  name: 'content-security-policy',
  apply: 'build' as const,
  transformIndexHtml: () => [{
    tag: 'meta',
    injectTo: 'head-prepend' as const,
    attrs: {
      'http-equiv': 'Content-Security-Policy',
      // Verovio(악보 그리기)는 WebAssembly이고 별도 Worker에서 돈다.
      content: "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; " +
        "img-src data: blob:; font-src data:",
    },
  }],
}

export default defineConfig({
  main: {
    resolve: { alias: { '@shared': shared } },
    build: {
      // 배포본에는 node_modules가 없으므로 번들에 넣는다.
      externalizeDeps: { exclude: ['fflate'] },
      rollupOptions: { input: resolve(import.meta.dirname, 'src/main/index.ts') },
    },
  },
  preload: {
    resolve: { alias: { '@shared': shared } },
    build: {
      // sandbox가 켜진 preload는 CommonJS만 읽을 수 있다.
      rollupOptions: {
        input: resolve(import.meta.dirname, 'src/preload/index.ts'),
        output: { format: 'cjs', entryFileNames: 'index.cjs' },
      },
    },
  },
  renderer: {
    root: resolve(import.meta.dirname, 'src/renderer'),
    resolve: { alias: { '@shared': shared } },
    build: { rollupOptions: { input: resolve(import.meta.dirname, 'src/renderer/index.html') } },
    server: { host: '127.0.0.1', port: 5178 },
    worker: { format: 'es' },
    plugins: [react(), contentSecurityPolicy],
  },
})
