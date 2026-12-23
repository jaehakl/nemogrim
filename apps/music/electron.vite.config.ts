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
      content: "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
        "img-src https://*.googleusercontent.com https://*.ytimg.com https://*.ggpht.com https://music.youtube.com https://www.gstatic.com; connect-src 'none'",
    },
  }],
}

export default defineConfig({
  main: {
    // fflate(youtubei.js가 사용)의 Node용 파일은 require를 직접 선언해 electron-vite가 넣는 require와 충돌한다.
    resolve: { alias: { '@shared': shared, fflate: 'fflate/browser' } },
    build: {
      // 배포본에는 node_modules가 없으므로 번들에 넣는다.
      externalizeDeps: { exclude: ['youtubei.js'] },
      rollupOptions: { input: resolve(import.meta.dirname, 'src/main/index.ts') },
    },
  },
  preload: {
    resolve: { alias: { '@shared': shared } },
    build: {
      // sandbox가 켜진 preload는 CommonJS만 읽을 수 있다.
      rollupOptions: {
        input: {
          index: resolve(import.meta.dirname, 'src/preload/index.ts'),
          youtube: resolve(import.meta.dirname, 'src/preload/youtube.ts'),
        },
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: resolve(import.meta.dirname, 'src/renderer'),
    resolve: { alias: { '@shared': shared } },
    build: {
      rollupOptions: {
        input: {
          player: resolve(import.meta.dirname, 'src/renderer/player.html'),
        },
      },
    },
    server: { host: '127.0.0.1', port: 5175 },
    plugins: [react(), contentSecurityPolicy],
  },
})
