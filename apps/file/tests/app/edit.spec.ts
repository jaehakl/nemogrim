import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { Harness } from './harness'

const app = new Harness()
test.beforeAll(() => app.start())
test.afterAll(() => app.stop())
test.afterEach(() => expect(app.problems.splice(0)).toEqual([]))

const editor = () => app.page.locator('.cm-content')
const status = () => app.page.locator('.preview__status')
const marked = (name: string) => app.file(name).locator('.unsaved')

test('고치고 Ctrl+S로 저장해도 줄바꿈과 커서가 그대로다', async () => {
  const { page } = app
  await app.open('가 메모.txt')
  await editor().click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.type('새 글 ')
  await expect(marked('가 메모.txt')).toBeVisible()
  await app.shot('editing')
  await page.keyboard.press('Control+s')
  await expect(marked('가 메모.txt')).toHaveCount(0)
  expect(app.read('가 메모.txt')).toBe('새 글 첫 줄\r\n둘째 줄 나무\r\n')
  await page.waitForTimeout(500)
  await page.keyboard.type('이어서 ')
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  await expect(editor()).toContainText('첫 줄')
  await expect(editor()).not.toContainText('새 글')
  await page.keyboard.press('Control+s')
  await expect.poll(() => app.read('가 메모.txt')).toBe('첫 줄\r\n둘째 줄 나무\r\n')
})

test('다른 파일에 다녀와도 고친 내용과 실행 취소가 남는다', async () => {
  const { page } = app
  await app.open('빈 파일.txt')
  await editor().click()
  await page.keyboard.type('적는 중')
  await app.open('사진.png')
  await expect(marked('빈 파일.txt')).toBeVisible()
  await app.open('빈 파일.txt')
  await expect(editor()).toHaveText('적는 중')
  await editor().click()
  await page.keyboard.press('Control+z')
  await expect(marked('빈 파일.txt')).toHaveCount(0)
  expect(app.read('빈 파일.txt')).toBe('')
})

test('CP949는 그대로 저장하고, 쓸 수 없는 글자는 묻는다', async () => {
  const { page } = app
  const path = join(app.files, '나 옛글.txt')
  const original = readFileSync(path)
  await app.open('나 옛글.txt')
  await editor().click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type('!')
  await page.keyboard.press('Control+s')
  await expect.poll(() => readFileSync(path)).toEqual(Buffer.concat([original, Buffer.from('!')]))
  await page.keyboard.insertText('😀')
  await page.keyboard.press('Control+s')
  await expect(app.dialog()).toContainText('😀')
  await app.shot('unencodable')
  await app.dialog().getByRole('button', { name: 'UTF-8' }).click()
  await expect.poll(() => readFileSync(path, 'utf8')).toBe('완성형 한글!😀')
  await expect(status()).toContainText('UTF-8')
})

test('다른 프로그램이 먼저 고쳤으면 덮어쓰지 않는다', async () => {
  const { page } = app
  const path = join(app.files, '가 메모.txt')
  await app.open('가 메모.txt')
  await editor().click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.type('내 것 ')
  writeFileSync(path, '남의 것')
  await expect(page.locator('.notice')).toBeVisible()
  await page.keyboard.press('Control+s')
  await expect(app.dialog()).toBeVisible()
  await app.shot('conflict')
  await page.keyboard.press('Escape')
  await expect(app.dialog()).toHaveCount(0)
  expect(app.read('가 메모.txt')).toBe('남의 것')
  await page.locator('.notice button').click()
  await expect(editor()).toHaveText('남의 것')
  await expect(marked('가 메모.txt')).toHaveCount(0)
})

test('마크다운 보기에 저장하지 않은 내용이 나온다', async () => {
  const { page } = app
  await app.open('다 노트.md')
  await page.getByRole('tab', { name: '편집' }).click()
  await editor().click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.type('# 머리말\n\n')
  await page.getByRole('tab', { name: '보기' }).click()
  await expect(page.locator('.markdown h1').first()).toHaveText('머리말')
  expect(app.read('다 노트.md')).toMatch(/^# 제목/)
})

test('닫을 때 저장할지 묻는다', async () => {
  await expect(marked('다 노트.md')).toBeVisible()
  app.requestClose()
  await expect(app.dialog()).toContainText('다 노트.md')
  await app.shot('close')
  await app.dialog().getByRole('button', { name: '취소' }).click()
  await expect(app.dialog()).toHaveCount(0)
  expect(app.process.exitCode).toBeNull()
  app.requestClose()
  await app.dialog().getByRole('button', { name: '모두 저장' }).click()
  await app.exited()
  expect(app.read('다 노트.md')).toMatch(/^# 머리말\n\n# 제목/)
})
