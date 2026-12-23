import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { Harness } from './harness'

const app = new Harness()
test.beforeAll(() => app.start())
test.afterAll(() => app.stop())
test.afterEach(() => expect(app.problems.splice(0)).toEqual([]))

test('Office 문서는 설치된 프로그램으로 보여 준다', async () => {
  const { page } = app
  for (const name of ['워드.docx', '엑셀.xlsx', '워드.docx']) {
    await app.open(name)
    await expect(page.locator('.native')).toBeVisible()
    await expect(page.locator('.native .spinner')).toHaveCount(0, { timeout: 25_000 })
  }
  // 미리보기가 초점을 가져가지 않아 방향키로 계속 넘어갈 수 있어야 한다.
  await page.keyboard.press('ArrowUp')
  await expect(page.locator('.preview__name')).not.toHaveText('워드.docx')
  await expect(page.locator('.native .spinner')).toHaveCount(0, { timeout: 25_000 })
})

test('방향키를 빠르게 눌러도 마지막 파일을 보여 준다', async () => {
  const { page } = app
  await app.open('가 메모.txt')
  await page.keyboard.press('Home')
  const count = await page.getByRole('option').count()
  for (let index = 1; index < count; index += 1) await page.keyboard.press('ArrowDown')
  for (let index = 1; index < count; index += 1) await page.keyboard.press('ArrowUp')
  await app.file('가 메모.txt').click()
  await expect(page.locator('.cm-content')).toContainText('둘째 줄 나무')
  await expect(page.locator('.viewer')).toHaveCount(1)
})

test('메뉴와 대화상자가 Office 미리보기에 가리지 않는다', async () => {
  const { page } = app
  const visible = () => Number(execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(import.meta.dirname, 'popup.ps1'), '-AppPid', String(app.pid), '-Office'], { encoding: 'utf8' }))
  await app.open('워드.docx')
  await expect(page.locator('.native')).toBeVisible()
  await expect(page.locator('.native .spinner')).toHaveCount(0, { timeout: 25_000 })
  await expect.poll(visible, { timeout: 15_000 }).toBe(1)
  const tab = page.locator('.favorites')
  await page.getByRole('button', { name: '즐겨찾기', exact: true }).click()
  await tab.locator('.branch').click({ button: 'right' })
  await expect(page.locator('.menu')).toBeVisible()
  await expect.poll(visible).toBe(0)
  await page.keyboard.press('Escape')
  await expect.poll(visible).toBe(1)
  await page.getByRole('button', { name: '설정', exact: true }).click()
  await expect(page.locator('dialog.settings')).toBeVisible()
  await expect.poll(visible).toBe(0)
  await page.keyboard.press('Escape')
  await expect.poll(visible).toBe(1)
})
