import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { Harness } from './harness'

const app = new Harness()
test.beforeAll(() => app.start())
test.afterAll(() => app.stop())
test.afterEach(() => expect(app.problems.splice(0)).toEqual([]))

test('목록과 이동', async () => {
  const { page } = app
  await expect(page.getByRole('option').first()).toContainText('하위 폴더')
  await app.shot('list')
  await app.file('하위 폴더').dblclick()
  await expect(app.file('안쪽.txt')).toBeVisible()
  await page.keyboard.press('Backspace')
  await expect(app.file('하위 폴더')).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Alt+ArrowLeft')
  await expect(app.file('안쪽.txt')).toBeVisible()
  await page.keyboard.press('Alt+ArrowRight')
  await page.getByLabel('이름으로 거르기').fill('hwpx')
  await expect(page.getByRole('option')).toHaveCount(1)
  await page.getByLabel('이름으로 거르기').fill('')
})

test('바뀐 폴더를 저절로 반영한다', async () => {
  const path = join(app.files, '새로 생김.txt')
  writeFileSync(path, '처음')
  await app.open('새로 생김.txt')
  await expect(app.page.locator('.cm-content')).toContainText('처음')
  await new Promise((done) => setTimeout(done, 30))
  writeFileSync(path, '고친 내용')
  await expect(app.page.locator('.cm-content')).toContainText('고친 내용')
  rmSync(path)
  await expect(app.file('새로 생김.txt')).toHaveCount(0)
})

test('볼 수 없는 파일은 이유를 알려 준다', async () => {
  const { page } = app
  await app.open('손상.hwp')
  await expect(page.locator('.empty')).toContainText('한글로 열기')
  await app.shot('broken')
  await app.open('모름.bin')
  await expect(page.locator('.empty')).toContainText('지원하지 않는 형식')
  await app.open('받은 문서.docx')
  await expect(page.locator('.empty')).toContainText('인터넷에서 받은 파일')
})

test('더블클릭과 Enter로 실행한다', async () => {
  const result = join(app.files, 'launched.log')
  const run = async (action: () => Promise<void>) => {
    rmSync(result, { force: true })
    await action()
    await expect.poll(() => existsSync(result) && readFileSync(result).length > 0, { timeout: 10_000 }).toBe(true)
  }
  await run(() => app.file('실행 시험.bat').dblclick())
  await run(() => app.page.keyboard.press('Enter'))
})
