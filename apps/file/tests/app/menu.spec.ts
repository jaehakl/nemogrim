import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { Harness } from './harness'

const app = new Harness()
test.beforeAll(() => app.start())
test.afterAll(() => app.stop())
test.afterEach(() => expect(app.problems.splice(0)).toEqual([]))

test('오른쪽 클릭하면 Windows 메뉴가 앞에 뜬다', async () => {
  const menuOf = async (name: string) => {
    await app.file(name).click({ button: 'right' })
    const shot = process.env.FILE_SHOTS ? ['-Shot', join(process.env.FILE_SHOTS, `windows-menu-${name}.png`)] : []
    const answer = execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(import.meta.dirname, 'popup.ps1'), '-AppPid', String(app.pid), ...shot], { encoding: 'utf8' })
    return JSON.parse(answer) as { found: boolean; front: boolean; items: string[] }
  }
  const folder = await menuOf('하위 폴더')
  expect(folder).toMatchObject({ found: true, front: true })
  expect(folder.items.slice(0, 2)).toEqual(['새 탭에서 열기', '즐겨찾기에 추가'])
  const file = await menuOf('가 메모.txt')
  expect(file).toMatchObject({ found: true, front: true })
  expect(file.items.join()).toMatch(/삭제|이름|속성/)
  // 메뉴를 닫은 뒤에도 앱이 그대로 움직인다.
  await app.open('사진.png')
})

test('사이드바의 하위 폴더를 Windows 메뉴로 이름을 바꾸고 지운다', async () => {
  const { page } = app
  mkdirSync(join(app.files, '정리할 것', '안쪽'), { recursive: true })
  const pick = (item: string) => {
    const answer = execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(import.meta.dirname, 'popup.ps1'), '-AppPid', String(app.pid), '-Pick', item], { encoding: 'utf8' })
    return JSON.parse(answer) as { picked: boolean; items: string[] }
  }
  const branch = (...names: string[]) => page.locator('.branch').filter({ has: page.locator(`.branch__name[title="${join(app.files, ...names).replaceAll('\\', '\\\\')}"]`) })
  await page.getByRole('button', { name: '즐겨찾기', exact: true }).click()
  await branch().first().locator('.branch__toggle').click()
  await branch('정리할 것').first().click({ button: 'right' })
  const renamed = pick('이름')
  expect(renamed, renamed.items.join()).toMatchObject({ picked: true })
  expect(renamed.items.slice(0, 3)).toEqual(['새 탭에서 열기', '즐겨찾기에 추가', '용량 분석'])
  // 목록에도 같은 폴더가 있지만 이름 칸은 누른 곳에만 뜬다.
  await expect(page.getByLabel('새 이름')).toHaveCount(1)
  await page.getByLabel('새 이름').fill('정리한 것')
  await page.keyboard.press('Enter')
  await expect(branch('정리한 것').first()).toBeVisible()
  await expect(app.file('정리한 것')).toBeVisible()

  await branch('정리한 것').first().click({ button: 'right' })
  const removed = pick('삭제')
  expect(removed, removed.items.join()).toMatchObject({ picked: true })
  await expect(app.dialog()).toContainText('정리한 것')
  expect(app.exists('정리한 것')).toBe(true)
  await app.dialog().getByRole('button', { name: '휴지통으로 보내기' }).click()
  await expect(branch('정리한 것')).toHaveCount(0)
  expect(app.exists('정리한 것')).toBe(false)
})

test('설정에서 Windows 창으로 폴더를 고른다', async () => {
  const { page } = app
  const press = (button: 1 | 2) =>
    execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(import.meta.dirname, 'picker.ps1'), '-AppPid', String(app.pid), '-Button', String(button)], { encoding: 'utf8' }).trim()
  await page.getByRole('button', { name: '설정', exact: true }).click()
  await page.getByLabel('시작할 때').selectOption('folder')
  const field = page.getByLabel('시작 폴더')
  const inside = join(app.files, '하위 폴더')
  await field.fill(inside)
  await page.getByRole('button', { name: '고르기…' }).first().click()
  expect(press(2)).toBe('pressed')
  await expect(field).toHaveValue(inside)
  await field.fill(app.files)
  await page.getByRole('button', { name: '고르기…' }).first().click()
  expect(press(1)).toBe('pressed')
  // 아무것도 고르지 않고 누르면 처음 보인 폴더가 된다.
  await expect(field).toHaveValue(app.files)
  await page.waitForTimeout(500)
  await expect(page.locator('.toast--error')).toHaveCount(0)
  await page.keyboard.press('Escape')
})

test('보고 있는 폴더의 속성 창을 연다', async () => {
  const { page } = app
  await page.locator('.files__foot').click({ button: 'right', position: { x: 200, y: 8 } })
  await page.getByRole('menuitem', { name: '속성' }).click()
  const title = execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(import.meta.dirname, 'properties.ps1'), '-AppPid', String(app.pid)], { encoding: 'utf8' }).trim()
  expect(title).toContain('시험 폴더')
  await page.waitForTimeout(300)
  await expect(page.locator('.toast--error')).toHaveCount(0)
})
