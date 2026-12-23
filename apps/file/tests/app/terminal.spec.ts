import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { Harness } from './harness'

const app = new Harness()
test.beforeAll(async () => {
  await app.start()
  mkdirSync(join(app.files, "it's [1] $x 폴더"))
})
test.afterAll(() => app.stop())
test.afterEach(() => expect(app.problems.splice(0)).toEqual([]))

const rows = () => app.page.locator('.terminal .xterm-rows')
const text = async () => (await rows().innerText()).replace(/\u00a0/g, ' ')
/** 화면에서 접힌 줄을 이어 붙인 것에 들어 있는지 본다. */
const shows = (wanted: string) => expect.poll(async () => (await text()).replace(/[\s]/g, ''), { timeout: 20_000 }).toContain(wanted.replace(/\s/g, ''))
const focus = () => app.page.locator('.terminal .xterm-screen').click()

test('목록과 터미널이 서로를 따라간다', async () => {
  const { page } = app
  await shows('시험 폴더>')
  await app.shot('terminal')
  await focus()
  await page.keyboard.type('cd "하위 폴더"\r')
  await expect(app.file('안쪽.txt')).toBeVisible({ timeout: 15_000 })
  await expect(app.tab('하위 폴더')).toHaveCount(1)
  // 초점은 터미널에 남아 있다. 치던 글자를 둔 채 목록을 옮긴다.
  await page.keyboard.type("'남' + '음'")
  await page.getByRole('button', { name: '상위 폴더' }).click()
  await expect(app.file('하위 폴더')).toBeVisible()
  await app.file("it's [1] $x 폴더").dblclick()
  await shows("it's [1] $x 폴더> '남' + '음'")
  // 두 줄이 된 프롬프트도 다시 쓸 때 찌꺼기를 남기지 않는다. cd 앞의 것과 지금 것뿐이다.
  expect((await text()).match(/PS C:/g)).toHaveLength(2)
  await focus()
  await page.keyboard.press('Enter')
  await shows('남음')
  await app.shot('terminal-moved')
  await page.keyboard.type('cd ..\r')
  await expect(app.file('하위 폴더')).toBeVisible()
})

test('한글 조합이 겹치거나 빠지지 않는다', async () => {
  const { page } = app
  await focus()
  const ime = await page.context().newCDPSession(page)
  await page.keyboard.type("echo '")
  for (const [steps, done] of [[['ㅎ', '하', '한'], '한'], [['ㄱ', '그', '글'], '글']] as const) {
    for (const step of steps) {
      await ime.send('Input.imeSetComposition', { text: step, selectionStart: 1, selectionEnd: 1 })
      // 사람의 타자보다 빠른 간격이다. 간격이 아예 없으면 xterm이 글자를 놓칠 때가 있다.
      await page.waitForTimeout(15)
    }
    await ime.send('Input.insertText', { text: done })
    await page.waitForTimeout(15)
  }
  await page.keyboard.type("!'\r")
  await shows("echo '한글!' 한글!")
})

test('콘솔이 UTF-8이어도 한글이 든 표에 빈 줄이 끼지 않는다', async () => {
  const { page } = app
  await focus()
  await page.keyboard.type('cls; [Console]::OutputEncoding = [Text.Encoding]::UTF8; ls *.txt\r')
  await shows('빈 파일.txt')
  const lines = (await rows().locator('> div').allInnerTexts()).map((line) => line.replace(/\u00a0/g, ' ').trimEnd())
  const first = lines.findIndex((line) => line.startsWith('-a----'))
  expect(lines.slice(first, first + 3).every((line) => line.startsWith('-a----'))).toBe(true)
  // 설정은 그대로고, 실패한 명령은 빨갛게 나오며 $?로 알 수 있다.
  await page.keyboard.type('cls; Get-Item nope; "ok=$? $([Console]::OutputEncoding.CodePage)"\r')
  await shows('ok=False 65001')
  const color = await rows().locator('span', { hasText: 'Get-Item' }).first().evaluate((span) => getComputedStyle(span).color)
  const [red, green, blue] = color.match(/\d+/g)!.map(Number)
  expect(red! > green! + 60 && red! > blue! + 60, color).toBe(true)
  await page.keyboard.type('Get-Item nope\r"last=$?"\r')
  await shows('last=False')
  await page.keyboard.type('cls\r')
})

test('명령이 실행 중이면 끝난 뒤에 옮기고, 닫기 전에 묻는다', async () => {
  const { page } = app
  await focus()
  await page.keyboard.type('Start-Sleep 5\r')
  await expect(page.locator('.tab__running')).toBeVisible()
  await app.file('하위 폴더').dblclick()
  await expect(page.locator('.terminal__note')).toContainText('하위 폴더')
  await page.keyboard.press('Control+w')
  await expect(app.dialog()).toBeVisible()
  await app.shot('running')
  await app.dialog().getByRole('button', { name: '취소' }).click()
  await shows('하위 폴더>')
  await expect(page.locator('.tab__running')).toHaveCount(0)
  await focus()
  await page.keyboard.type('ping -t 127.0.0.1\r')
  await expect(page.locator('.tab__running')).toBeVisible()
  await page.waitForTimeout(500)
  await page.keyboard.press('Control+c')
  await expect(page.locator('.tab__running')).toHaveCount(0)
})

test('화면을 다 쓰는 프로그램을 쓰고 되돌아온다', async () => {
  const { page } = app
  await focus()
  // 대체 화면에 그리고 키 하나를 기다리는 프로그램
  await page.keyboard.type("$e=[char]27; [Console]::Write(\"$e[?1049h$e[2J$e[3;5HFULLSCREEN\"); $k=[Console]::ReadKey($true); [Console]::Write(\"$e[?1049l\"); \"key=$($k.Key)\"\r")
  await expect.poll(async () => (await text()).trim(), { timeout: 10_000 }).toBe('FULLSCREEN')
  await page.keyboard.press('ArrowUp')
  await shows('key=UpArrow')
})

test('탭마다 터미널이 따로고, 숨겨도 이어진다', async () => {
  const { page } = app
  await focus()
  await page.keyboard.type("$mine='첫탭'\r")
  await page.locator('.crumb', { hasText: '하위 폴더' }).click({ button: 'middle' })
  await page.keyboard.press('Control+Tab')
  await shows('하위 폴더>')
  await focus()
  await page.keyboard.type('"[$mine]"\r')
  await shows('[]')
  await page.keyboard.press('Control+Tab')
  await page.keyboard.press('Control+`')
  await expect(page.locator('.terminal')).toHaveCount(0)
  await page.keyboard.press('Control+`')
  await focus()
  await page.keyboard.type('"[$mine]"\r')
  await shows('[첫탭]')
})

test('셸을 끝내면 다시 열 수 있고, 쏟아지는 출력에도 화면이 멈추지 않는다', async () => {
  const { page } = app
  await focus()
  await page.keyboard.type('exit\r')
  await page.getByRole('button', { name: '다시 열기' }).click()
  await shows('하위 폴더>')
  await focus()
  await page.keyboard.type("1..20000 | % { 'y' * 80 }; 'finished'\r")
  const slowest = await page.evaluate(async () => {
    let [last, worst] = [performance.now(), 0]
    const until = last + 3000
    while (last < until) {
      await new Promise((done) => setTimeout(done, 10))
      worst = Math.max(worst, performance.now() - last)
      last = performance.now()
    }
    return worst
  })
  expect(slowest).toBeLessThan(500)
  await page.keyboard.press('Control+c')
  await expect(page.locator('.tab__running')).toHaveCount(0, { timeout: 15_000 })
})
