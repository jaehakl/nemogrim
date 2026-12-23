import { defineConfig } from '@playwright/test'

// 다른 창이 뜨면 Windows 메뉴가 닫히고 진짜 마우스는 가려진다. 그 둘은 나머지가 끝난 뒤에 하나씩 돌린다.
const alone = /(menu|drag)\.spec/

// 파일마다 앱과 데이터 폴더가 따로라 동시에 돌린다. Office를 쓰는 시험은 office.spec.ts에만 둔다.
export default defineConfig({
  testDir: 'tests/app', timeout: 60_000, workers: 3, reporter: 'list', outputDir: 'test-results',
  projects: [{ name: 'app', testIgnore: alone }, { name: 'alone', testMatch: alone, dependencies: ['app'], workers: 1 }],
})
