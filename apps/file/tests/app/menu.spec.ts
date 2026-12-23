import { execFileSync } from 'node:child_process'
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
