import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { Harness } from './harness'

const app = new Harness()
const NAME = '읽기.md'
const SOURCE = `# 읽기 시험

![그림](사진.png)

**중요한 문장**은 여기에 있고 [링크 글자](https://example.com)와 \`코드\`도 있다.

| 이름 | 값 |
|---|---|
| 사과 | 열 개 |

\`\`\`
코드 블록
\`\`\`

${'긴 문단이 이어진다.\n\n'.repeat(40)}마지막 문단
`
test.beforeAll(async () => {
  await app.start()
  writeFileSync(join(app.files, NAME), SOURCE)
  await expect(app.file(NAME)).toBeVisible()
})
test.afterAll(() => app.stop())
test.beforeEach(async () => {
  writeFileSync(join(app.files, NAME), SOURCE)
  await app.open(NAME)
  await expect(app.page.locator('.markdown mark, .markdown .note')).toHaveCount(0)
  await expect(app.page.locator('.markdown h1')).toHaveText('읽기 시험')
})
test.afterEach(() => expect(app.problems.splice(0)).toEqual([]))

/** 글자를 마우스로 끌어 고르고 그 위에서 오른쪽 버튼을 누른다. */
async function drag(from: string, to = from): Promise<void> {
  const { page } = app
  // 그림이 늦게 뜨면 글자의 위치가 밀린다.
  await expect.poll(() => page.locator('.markdown img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(640)
  const box = (needle: string, end: boolean) => page.evaluate(([text, last]) => {
    const walker = document.createTreeWalker(document.querySelector('.markdown')!, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const at = walker.currentNode.textContent!.indexOf(text)
      if (at < 0) continue
      const range = document.createRange()
      range.setStart(walker.currentNode, at)
      range.setEnd(walker.currentNode, at + text.length)
      range.startContainer.parentElement!.scrollIntoView({ block: 'nearest' })
      const { left, right, top, height } = range.getBoundingClientRect()
      return { x: last ? right : left, y: top + height / 2 }
    }
    throw new Error(text)
  }, [needle, end] as const)
  const start = await box(from, false)
  const end = await box(to, true)
  await page.mouse.move(start.x + 1, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 6 })
  await page.mouse.up()
  await page.mouse.click((start.x + end.x) / 2, end.y, { button: 'right' })
  await expect(page.locator('.menu')).toBeVisible()
}
const choose = (name: string) => app.page.locator('.menu').getByRole(/강조 |글자색 |밑줄|굵게|기울임|취소선/.test(name) && !name.includes('지우기') ? 'menuitemcheckbox' : 'menuitem', { name }).click()
const text = () => app.read(NAME)

test('끌어서 고르고 강조하면 바로 저장되고 Ctrl+Z로 되돌린다', async () => {
  const { page } = app
  await drag('문장')
  await app.shot('annotate-menu')
  await choose('강조 노랑')
  await expect(page.locator('.markdown mark')).toHaveText('문장')
  await expect.poll(text).toBe(SOURCE.replace('**중요한 문장**은', '**중요한** <mark>**문장**</mark>은'))
  await expect(page.locator('.preview .unsaved')).toHaveCount(0)
  await drag('링크', '글자')
  await choose('글자색 빨강')
  await drag('사과')
  await choose('밑줄')
  await expect.poll(text).toContain('| <u>사과</u> | 열 개 |')
  await app.shot('annotate-result')
  for (let step = 0; step < 3; step += 1) await page.keyboard.press('Control+z')
  await expect.poll(text).toBe(SOURCE)
  await page.keyboard.press('Control+y')
  await expect.poll(text).toContain('<mark>**문장**</mark>')
})

test('칠해도 스크롤과 그림이 그대로다', async () => {
  const { page } = app
  const scroller = page.locator('.viewer__scroll')
  await expect.poll(() => page.locator('.markdown img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(640)
  await page.locator('.markdown img').evaluate((image) => image.setAttribute('data-same', ''))
  await drag('마지막 문단')
  const before = await scroller.evaluate((element) => element.scrollTop)
  expect(before).toBeGreaterThan(200)
  await choose('강조 초록')
  await expect(page.locator('.markdown mark')).toHaveText('마지막 문단')
  expect(await scroller.evaluate((element) => element.scrollTop)).toBe(before)
  await expect(page.locator('.markdown img[data-same]')).toHaveCount(1)
  await expect.poll(text).toContain('마지막 문단</mark>')
})

test('여러 문단에 걸쳐 칠하고, 고르지 않고 지운다', async () => {
  const { page } = app
  await drag('여기에', '열 개')
  await choose('강조 파랑')
  await expect(page.locator('.markdown mark').first()).toBeVisible()
  await expect(page.locator('.markdown td mark')).toHaveText(['사과', '열 개'])
  await expect.poll(text).toContain('| <mark style="background:#90caf9">사과</mark> |')
  await page.locator('.markdown td mark').first().click({ button: 'right' })
  await choose('강조 지우기')
  await expect(page.locator('.markdown td mark')).toHaveText(['열 개'])
  await expect.poll(text).toContain('| 사과 | <mark style="background:#90caf9">열 개</mark> |')
})

test('메모를 달고 고치고 지운다', async () => {
  const { page } = app
  await drag('사과')
  await choose('메모 추가…')
  await page.getByLabel('메모 내용').fill('맛있다 | "아주"\n둘째 줄')
  await app.shot('annotate-note')
  await app.dialog().getByRole('button', { name: '저장' }).click()
  await expect(page.locator('.markdown .note')).toHaveAttribute('title', '맛있다 | "아주"\n둘째 줄')
  await expect.poll(text).toContain('| <span title="맛있다 &#124; &quot;아주&quot;&#10;둘째 줄">사과</span> |')
  await page.locator('.markdown .note').click()
  await expect(page.getByLabel('메모 내용')).toHaveValue('맛있다 | "아주"\n둘째 줄')
  await app.dialog().getByRole('button', { name: '메모 지우기' }).click()
  await expect.poll(text).toBe(SOURCE)
})

test('링크 위에서 오른쪽 클릭하면 주소를 복사할 수 있다', async () => {
  await app.page.locator('.markdown a').click({ button: 'right' })
  await expect(app.page.locator('.menu').getByRole('menuitem')).toHaveText(['링크 주소 복사'])
  await app.page.keyboard.press('Escape')
})

test('코드 블록에는 넣을 수 없다고 알린다', async () => {
  await drag('코드 블록')
  await expect(app.page.locator('.menu')).toContainText('코드 블록에는 서식을 넣을 수 없습니다')
  await expect(app.page.locator('.menu').getByRole('menuitemcheckbox')).toHaveCount(0)
  await app.page.keyboard.press('Escape')
})

test('편집하다 만 내용이 있으면 저절로 저장하지 않는다', async () => {
  const { page } = app
  await page.getByRole('tab', { name: '편집' }).click()
  await page.locator('.cm-content').click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.type('쓰는 중\n\n')
  await page.getByRole('tab', { name: '보기' }).click()
  await drag('사과')
  await choose('강조 노랑')
  await expect(page.locator('.markdown mark')).toHaveText('사과')
  await expect(page.locator('.preview .unsaved')).toBeVisible()
  expect(text()).toBe(SOURCE)
  await page.keyboard.press('Control+s')
  await expect.poll(text).toBe(`쓰는 중\n\n${SOURCE.replace('사과', '<mark>사과</mark>')}`)
})
