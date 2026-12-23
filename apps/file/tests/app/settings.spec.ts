import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { EXE, Harness } from './harness'
import { createSamples } from './samples'

let app: Harness
const home = () => join(app.root, 'home')
const local = () => join(app.root, 'local', 'Nemogrim File')
const saved = (folder: string) => JSON.parse(readFileSync(join(folder, 'settings.json'), 'utf8')) as Record<string, unknown>
const config = () => readFileSync(join(home(), 'nemogrim-file.ini'), 'utf8')

/** 저장 폴더를 바꿔 보려면 환경 변수로 정하지 않은 앱이어야 한다. 사용자의 설정은 건드리지 않는다. */
test.beforeEach(async () => {
  app = new Harness()
  app.root = mkdtempSync(join(tmpdir(), 'nemogrim-file-app-'))
  app.files = join(app.root, '시험 폴더')
  createSamples(app.files)
  mkdirSync(home())
  mkdirSync(join(app.root, 'local'))
  app.env = { LOCALAPPDATA: join(app.root, 'local') }
  app.copy = join(home(), 'nemogrim-file.exe')
  copyFileSync(EXE, app.copy)
  await app.launch()
})
test.afterEach(async () => {
  await app.stop()
  expect(app.problems.splice(0)).toEqual([])
})

const settings = () => app.page.locator('dialog.settings')
const open = async () => {
  await app.page.getByRole('button', { name: '설정', exact: true }).click()
  await expect(settings()).toBeVisible()
}
const folder = () => settings().getByLabel('저장 폴더')
const apply = () => settings().getByRole('button', { name: '적용' }).click()
const answer = (name: string) => app.dialog().last().getByRole('button', { name, exact: true }).click()

test('바꾸면 열린 화면에 바로 적용되고 다시 켜도 남는다', async () => {
  const { page } = app
  writeFileSync(join(app.files, '긴 줄.txt'), '가나다 '.repeat(500))
  await app.open('긴 줄.txt')
  const content = page.locator('.cm-content')
  await expect(content).toHaveClass(/cm-lineWrapping/)
  await expect(page.locator('.terminal .xterm-rows')).toContainText('시험 폴더>', { timeout: 20_000 })
  const cells = () => page.locator('.terminal .xterm-rows > div').first().evaluate((row) => row.getBoundingClientRect().height)
  const before = await cells()

  await page.locator('.files__scroll').focus()
  await page.keyboard.press('Control+,')
  await app.shot('settings')
  await settings().getByLabel('텍스트 글자 크기').fill('24')
  await expect(page.locator('.code')).toHaveCSS('font-size', '24px')
  // 범위를 벗어난 값은 쓰지 않고, 칸을 떠나면 지금 값으로 돌아온다.
  await settings().getByLabel('텍스트 글자 크기').fill('240')
  await expect(page.locator('.code')).toHaveCSS('font-size', '24px')
  await settings().getByLabel('자동 줄바꿈').uncheck()
  await expect(settings().getByLabel('텍스트 글자 크기')).toHaveValue('24')
  await expect(content).not.toHaveClass(/cm-lineWrapping/)
  await settings().getByLabel('글자 크기', { exact: true }).fill('22')
  await expect.poll(cells).toBeGreaterThan(before + 4)
  await expect(app.file('숨김.txt')).toHaveCount(0)
  await settings().getByLabel('셸').selectOption('windows')
  await settings().getByLabel('시작할 때').selectOption('folder')
  await expect(settings().getByLabel('시작 폴더')).toHaveValue(app.files)
  await settings().getByLabel('휴지통으로 보내기 전에 확인').check()
  await settings().getByLabel('터미널 표시').uncheck()
  await expect(page.locator('.terminal')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(settings()).toHaveCount(0)

  await app.file('긴 줄.txt').click()
  await page.keyboard.press('Delete')
  await expect(app.dialog()).toContainText('1개 항목을 휴지통으로 보낼까요?')
  await answer('취소')
  expect(app.exists('긴 줄.txt')).toBe(true)
  await app.file('하위 폴더').dblclick()
  await expect(app.file('안쪽.txt')).toBeVisible()

  app.requestClose()
  await app.exited()
  await app.launch([])
  await expect(app.page.locator('.tab')).toHaveCount(1)
  await app.open('긴 줄.txt')
  await expect(app.page.locator('.code')).toHaveCSS('font-size', '24px')
  await expect(app.page.locator('.cm-content')).not.toHaveClass(/cm-lineWrapping/)
  await expect(app.page.locator('.terminal')).toHaveCount(0)
  expect(saved(local())).toMatchObject({ textSize: 24, terminalSize: 22, wrap: false, shell: 'windows', start: 'folder', confirmDelete: true, terminal: false })
})

test('저장 폴더를 바꾸면 설정을 가져가고 다시 켜진다', async () => {
  await app.page.getByRole('button', { name: '즐겨찾기', exact: true }).click()
  await open()
  await expect(settings().getByRole('button', { name: '적용' })).toBeDisabled()

  // 쓸 수 없는 곳이면 아무것도 바꾸지 않는다.
  writeFileSync(join(home(), '파일'), '')
  await folder().fill('파일')
  await apply()
  await expect(settings().getByRole('alert')).toContainText('저장할 수 없습니다')
  expect(config()).toContain('data = %LOCALAPPDATA%\\Nemogrim File')

  // 저장하지 않은 파일이 있어 닫지 않기로 하면 그대로 둔다.
  await app.page.keyboard.press('Escape')
  await app.open('가 메모.txt')
  await app.page.locator('.cm-content').click()
  await app.page.keyboard.type('고침')
  await open()
  await folder().fill('내 설정')
  await apply()
  await answer('바꾸고 다시 시작')
  await expect(app.dialog().last()).toContainText('저장하지 않은 파일이 있습니다')
  await answer('취소')
  await expect(settings()).toBeVisible()
  expect(config()).toContain('data = %LOCALAPPDATA%\\Nemogrim File')
  expect(existsSync(join(home(), '내 설정'))).toBe(false)

  await apply()
  await answer('바꾸고 다시 시작')
  await answer('저장 안 함')
  await app.restarted()
  await expect(app.page.locator('.favorites .branch__name')).toHaveText('시험 폴더')
  expect(config()).toMatch(/^; [\s\S]*\r\ndata = 내 설정\r\n$/)
  expect(saved(join(home(), '내 설정'))).toMatchObject({ favorites: [{ path: app.files }] })
  expect(saved(local())).toMatchObject({ favorites: [{ path: app.files }] })
  await open()
  await expect(settings().locator('.settings__path')).toHaveText(join(home(), '내 설정'))
})

test('새 폴더에 이미 설정이 있으면 어느 쪽을 쓸지 묻는다', async () => {
  const other = join(app.root, '다른 곳')
  mkdirSync(other)
  writeFileSync(join(other, 'settings.json'), JSON.stringify({ favorites: [{ path: app.files, label: '저쪽 것' }], textSize: 19 }))
  await open()
  await folder().fill(other)
  await apply()
  await expect(app.dialog().last()).toContainText('이미 설정이 있습니다')
  await answer('그 폴더의 설정 쓰기')
  await app.restarted()
  await expect(app.page.locator('.favorites .branch__name')).toHaveText('저쪽 것')
  expect(saved(other)).toMatchObject({ textSize: 19, favorites: [{ label: '저쪽 것' }] })

  // 돌아올 때는 지금 설정으로 덮어쓴다.
  await open()
  await settings().getByRole('button', { name: '기본값' }).click()
  await apply()
  await answer('지금 설정으로 덮어쓰기')
  await app.restarted()
  await expect(app.page.locator('.favorites .branch__name')).toHaveText('저쪽 것')
  expect(saved(local())).toMatchObject({ textSize: 19 })
  expect(config()).toContain('data = %LOCALAPPDATA%\\Nemogrim File')
})
