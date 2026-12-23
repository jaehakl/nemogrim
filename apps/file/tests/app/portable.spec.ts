import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { EXE, Harness } from './harness'
import { createSamples } from './samples'

const CONFIG = 'nemogrim-file.ini'
let app: Harness

/** 실행 파일을 새 폴더에 복사한다. 사용자의 설정 폴더는 건드리지 않는다. */
test.beforeEach(() => {
  app = new Harness()
  app.root = mkdtempSync(join(tmpdir(), 'nemogrim-file-app-'))
  app.files = join(app.root, '시험 폴더')
  createSamples(app.files)
  mkdirSync(join(app.root, 'local'))
  mkdirSync(home())
  app.env = { LOCALAPPDATA: join(app.root, 'local') }
  app.copy = join(home(), 'nemogrim-file.exe')
  copyFileSync(EXE, app.copy)
})
test.afterEach(() => app.stop())

const home = () => join(app.root, "옮긴 [앱] 폴더's")
const standard = () => join(app.root, 'local', 'Nemogrim File')
const favorite = () => app.page.locator('.favorites .branch__name')

test('설정 파일을 만들고, 거기 적힌 폴더에 저장한다', async () => {
  await app.launch()
  await app.page.getByRole('button', { name: '즐겨찾기', exact: true }).click()
  await expect(favorite()).toHaveText('시험 폴더')
  app.requestClose()
  await app.exited()
  expect(JSON.parse(readFileSync(join(standard(), 'settings.json'), 'utf8'))).toMatchObject({ favorites: [{ path: app.files }], window: { maximized: false } })
  expect(readdirSync(home()).sort()).toEqual(['nemogrim-file.exe', CONFIG].sort())

  // 폴더를 바꾸면 새로 시작한다.
  const config = join(home(), CONFIG)
  const first = readFileSync(config, 'utf8')
  const changed = first.replace('data = %LOCALAPPDATA%\\Nemogrim File', 'data = 내 설정')
  expect(changed).not.toBe(first)
  writeFileSync(config, changed)
  await app.launch()
  await expect(favorite()).toHaveCount(0)
  await app.page.getByRole('button', { name: '즐겨찾기', exact: true }).click()
  // 한글 표를 바로잡는 명령도 이 폴더에 만들어져야 한다.
  const terminal = join(home(), '내 설정', 'terminal')
  await expect.poll(() => existsSync(terminal) && readdirSync(terminal).some((name) => /^out-\w+\.dll$/.test(name)), { timeout: 15_000 }).toBe(true)
  await app.open('시험 문서.hwp')
  await expect.poll(() => app.page.locator('.hwp__page img').first().evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(500)
  app.requestClose()
  await app.exited()

  await app.launch([])
  await expect(favorite()).toHaveText('시험 폴더')
  expect(readFileSync(config, 'utf8')).toBe(changed)
  expect(app.problems).toEqual([])
})

test('적힌 폴더를 쓸 수 없으면 알리고 기본 폴더를 쓴다', async () => {
  writeFileSync(join(home(), '파일'), '')
  writeFileSync(join(home(), CONFIG), 'data = 파일')
  const launched = app.launch()
  const title = () => execFileSync('powershell', ['-NoProfile', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; (Get-Process -Id ${app.pid} -ErrorAction SilentlyContinue).MainWindowTitle; exit 0`], { encoding: 'utf8' }).trim()
  await expect.poll(title, { timeout: 15_000 }).toBe('Nemogrim File 설정')
  app.requestClose()
  await launched
  expect(existsSync(join(standard(), 'webview'))).toBe(true)
})

test('쓸 수 없는 폴더에 두면 설정 파일 없이 기본 폴더를 쓴다', async () => {
  const deny = (action: string, ...rights: string[]) => execFileSync('icacls', [home(), action, ...rights], { stdio: 'ignore' })
  deny('/deny', `${process.env.USERNAME}:(WD,AD)`)
  try {
    await app.launch()
    expect(readdirSync(home())).toEqual(['nemogrim-file.exe'])
    expect(existsSync(join(standard(), 'webview'))).toBe(true)
  } finally {
    deny('/remove:d', process.env.USERNAME!)
  }
})
