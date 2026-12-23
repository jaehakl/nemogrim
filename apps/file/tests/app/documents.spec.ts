import { expect, test } from '@playwright/test'
import { Harness } from './harness'

const app = new Harness()
test.beforeAll(() => app.start())
test.afterAll(() => app.stop())
test.afterEach(() => expect(app.problems.splice(0)).toEqual([]))

test('텍스트와 마크다운', async () => {
  const { page } = app
  await app.open('나 옛글.txt')
  await expect(page.locator('.cm-content')).toContainText('완성형 한글')
  await expect(page.locator('.preview__status')).toHaveText('CP949')
  await app.open('다 노트.md')
  await expect(page.locator('.markdown h1')).toHaveText('제목')
  await expect.poll(() => page.locator('.markdown img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(640)
  expect(await page.evaluate(() => 'hacked' in window)).toBe(false)
  await page.locator('.markdown a').click()
  await expect(page).toHaveURL(/tauri\.localhost/)
  await page.keyboard.press('Control+f')
  await page.getByLabel('문서에서 찾기', { exact: true }).last().fill('나무')
  await expect(page.locator('.search-bar__result')).toHaveText('1 / 1')
  await app.shot('markdown')
  await page.keyboard.press('Escape')
})

for (const name of ['시험 문서.hwp', '시험 문서.hwpx']) {
  test(`한글 문서 보기, 찾기, 복사: ${name}`, async () => {
    const { page } = app
    await app.open(name)
    const image = page.locator('.hwp__page img').first()
    await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(500)
    await expect(page.locator('.preview__status')).toContainText(/1 \/ [2-9]쪽/)
    const first = page.locator('.hwp-text span span').first()
    await expect(page.locator('.hwp-text').first()).toContainText('1번째 문단입니다')
    await app.shot(name)
    const [from, to] = [(await first.boundingBox())!, (await page.locator('.hwp-text span span', { hasText: '문단입니다' }).first().boundingBox())!]
    await page.mouse.move(from.x + 1, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(to.x + to.width - 1, to.y + to.height / 2, { steps: 5 })
    await page.mouse.up()
    expect(await page.evaluate(() => getSelection()!.toString())).toContain('1번째 문단입니다')

    await page.keyboard.press('Control+f')
    await page.locator('.search-bar input').fill('100번째')
    await expect(page.locator('.search-bar__result')).toHaveText('1 / 1')
    const mark = page.locator('.mark--current')
    await expect(mark).toBeInViewport()
    // 강조가 실제 글자 위에 있어야 한다.
    const overlap = await mark.evaluate((element) => {
      const box = element.getBoundingClientRect()
      return [...document.querySelectorAll('.hwp-text span span')].some((run) => {
        const text = run.getBoundingClientRect()
        return run.textContent!.startsWith('100') && Math.abs(box.left - text.left) < 4 && box.top < text.bottom && box.bottom > text.top
      })
    })
    expect(overlap).toBe(true)
    await app.shot(`${name}-search`)
    await page.locator('.search-bar input').fill('시험')
    await expect(page.locator('.search-bar__result')).toHaveText('1 / 120')
    await page.keyboard.press('F3')
    await expect(page.locator('.search-bar__result')).toHaveText('2 / 120')
    await page.keyboard.press('Escape')
    const before = await page.locator('.hwp__page').first().evaluate((element) => element.clientWidth)
    await page.keyboard.press('Control+=')
    await expect.poll(() => page.locator('.hwp__page').first().evaluate((element) => element.clientWidth)).toBeGreaterThan(before)
  })
}

test('PDF 보기와 찾기', async () => {
  const { page } = app
  // pdf.js의 CSS가 앱의 다른 부분을 바꾸면 안 된다.
  const look = () => page.locator('.app *').evaluateAll((all) => all.filter((one) => !one.closest('.preview, .files')).map((one) => {
    const { color, backgroundColor, padding, borderRadius, width, position } = getComputedStyle(one)
    return [one.className.toString(), color, backgroundColor, padding, borderRadius, width, position].join()
  }))
  const before = await look()
  await app.open('문서.pdf')
  await expect(page.locator('.textLayer').first()).toContainText('Hello first page')
  await expect(page.locator('.preview__status')).toContainText('1 / 3쪽')
  expect(await look()).toEqual(before)
  await page.keyboard.press('Control+f')
  await page.locator('.search-bar input').fill('tree')
  await expect(page.locator('.search-bar__result')).toHaveText('1 / 2')
  await expect(page.locator('.textLayer .highlight.selected')).toHaveText('tree')
  await app.shot('pdf')
  await page.keyboard.press('Escape')
})

test('이미지, 소리, 내용과 확장자가 다른 파일', async () => {
  const { page } = app
  await app.open('사진.png')
  await expect(page.locator('.preview__status')).toContainText('640 × 400')
  await app.open('가짜.hwp')
  await expect(page.locator('.preview__status')).toContainText('64 × 48')
  await app.open('소리.wav')
  await expect.poll(() => page.locator('audio').evaluate((audio: HTMLAudioElement) => audio.duration)).toBeCloseTo(0.5, 1)
})
