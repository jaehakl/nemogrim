import { mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { Harness } from './harness'

const app = new Harness()
const KB = 1024
const put = (size: number, days: number, ...path: string[]) => {
  const file = join(app.files, ...path)
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, Buffer.alloc(size))
  const when = new Date(Date.now() - days * 86_400_000)
  utimesSync(file, when, when)
}
test.beforeAll(async () => {
  await app.start()
  put(600 * KB, 2000, '용량', '옛 자료', '큰 것.bin')
  put(150 * KB, 500, '용량', '옛 자료', '작은 것.bin')
  put(200 * KB, 100, '용량', '올해', '안', '보고서.bin')
  put(50 * KB, 1, '용량', '올해', '새 것.bin')
  put(24 * KB, 20, '용량', '메모.bin')
})
test.afterAll(() => app.stop())
test.afterEach(() => expect(app.problems.splice(0).filter((problem) => !/404.*nfile\.localhost/.test(problem))).toEqual([]))

const pane = () => app.page.locator('.preview .usage')
const total = () => pane().locator('.usage__total')
const foot = () => app.page.locator('.files__foot')
const background = async (item: string) => {
  await foot().click({ button: 'right', position: { x: 200, y: 8 } })
  await app.page.getByRole('menuitem', { name: item }).click()
}

test('폴더를 고르면 용량이 나오고 히트맵으로 들어갔다 나온다', async () => {
  const { page } = app
  await app.file('용량').click()
  await expect(total()).toHaveText(/^1(\.0+)? ?MB$/, { timeout: 5000 })
  await expect(pane().locator('.usage__facts')).toContainText('파일 5개 · 폴더 3개')
  await expect(pane().locator('.usage__name')).toHaveText(['옛 자료', '올해', '메모.bin'])
  const area = async (name: string) => {
    const box = (await pane().locator(`.tile[data-name="${name}"]`).boundingBox())!
    return box.width * box.height
  }
  expect((await area('옛 자료')) / (await area('올해'))).toBeGreaterThan(2.7)
  expect((await area('옛 자료')) / (await area('올해'))).toBeLessThan(3.3)
  await pane().locator('.tile[data-name="큰 것.bin"]').hover()
  await expect(pane().locator('.treemap__tip')).toContainText('58.6%')
  await app.shot('usage')

  await pane().locator('.tile[data-name="올해"]').click({ position: { x: 20, y: 8 } })
  await expect(pane().locator('.usage__name')).toHaveText(['안', '새 것.bin'])
  await app.shot('usage-inside')
  await pane().locator('.usage__trail').getByRole('button', { name: '용량', exact: true }).click()
  await expect(pane().locator('.usage__name')).toHaveCount(3)
  // 계산해 둔 하위 폴더는 들어가면 크기 칸에 바로 나온다.
  await pane().locator('.tile[data-name="옛 자료"]').dblclick({ position: { x: 20, y: 8 } })
  await expect(app.file('큰 것.bin')).toBeVisible()
  await page.keyboard.press('Backspace')
  await expect(app.file('올해')).toContainText('250')
  await app.shot('usage-list')
  await page.keyboard.press('Backspace')
  await expect(app.file('용량')).toBeVisible()
})

test('안의 것이 바뀌면 다시 골랐을 때 새로 계산한다', async () => {
  await app.file('용량').dblclick()
  await app.file('메모.bin').click()
  await app.page.keyboard.press('Delete')
  await expect(app.file('메모.bin')).toHaveCount(0)
  await app.page.keyboard.press('Backspace')
  await expect(app.file('용량')).toBeVisible()
  await app.file('가 메모.txt').click()
  await app.file('용량').click()
  await expect(total()).toHaveText('1000 KB', { timeout: 5000 })
})

test('보고 있는 폴더를 상태 줄에서 분석한다', async () => {
  await foot().getByRole('button', { name: '용량 분석' }).click()
  await expect(pane().locator('.usage__name', { hasText: '용량' })).toBeVisible({ timeout: 5000 })
  await expect(foot().getByRole('button')).not.toHaveText('용량 분석')
  await app.shot('usage-here')
  // 긴 목록은 끝까지 내려 볼 수 있다.
  await pane().locator('.usage__list li').last().scrollIntoViewIfNeeded()
  await expect(pane().locator('.usage__list li').last()).toBeInViewport()
  expect(await pane().evaluate((element) => element.scrollHeight > element.clientHeight && element.scrollTop > 0)).toBe(true)
})

test('폴더 안의 메뉴로 이름을 바꾸고, 지우고, 되돌린다', async () => {
  const { page } = app
  mkdirSync(join(app.files, '관리', '깊은 곳'), { recursive: true })
  await app.file('관리').dblclick()
  await app.file('깊은 곳').dblclick()
  await expect(page.locator('.tab[aria-selected=true], .tab--current').first()).toContainText('깊은 곳')
  await background('폴더 이름 바꾸기')
  await app.shot('rename-dialog')
  await page.getByLabel('새 폴더 이름').fill('바꾼 곳')
  await page.keyboard.press('Enter')
  await expect.poll(() => app.exists('관리', '바꾼 곳')).toBe(true)
  await expect(page.locator('.tab').first()).toContainText('바꾼 곳')

  await background('폴더 삭제')
  await expect(app.dialog()).toContainText('바꾼 곳')
  await app.dialog().getByRole('button', { name: '취소' }).click()
  expect(app.exists('관리', '바꾼 곳')).toBe(true)
  await background('폴더 삭제')
  await app.shot('delete-folder')
  await app.dialog().getByRole('button', { name: '휴지통으로 보내기' }).click()
  await expect(page.locator('.tab').first()).toContainText('관리')
  expect(app.exists('관리', '바꾼 곳')).toBe(false)
  await page.locator('.files__scroll').focus()
  await page.keyboard.press('Control+z')
  await expect(app.file('바꾼 곳')).toBeVisible()
  await page.keyboard.press('Backspace')
  await expect(app.file('가 메모.txt')).toBeVisible()
})

test('목록이 꽉 차도 빈 곳이 남고 드라이브는 저절로 계산하지 않는다', async () => {
  const { page } = app
  mkdirSync(join(app.files, '많음'))
  for (let index = 0; index < 80; index += 1) writeFileSync(join(app.files, '많음', `파일 ${index}.txt`), '')
  await app.file('많음').dblclick()
  await expect(app.file('파일 0.txt')).toBeVisible()
  await page.keyboard.press('End')
  const box = (await page.locator('.files__scroll').boundingBox())!
  await page.locator('.files__scroll').evaluate((element) => element.scrollTo(0, element.scrollHeight))
  await page.mouse.click(box.x + 60, box.y + box.height - 10, { button: 'right' })
  await expect(page.getByRole('menuitem', { name: '용량 분석' })).toBeVisible()
  await app.shot('background-menu')
  await page.keyboard.press('Escape')

  await page.locator('.sidebar, nav').getByText(/\(C:\)|^C:/).first().click()
  await expect(app.file('Windows')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.usage__drive')).toContainText('남음')
  await expect(pane().getByRole('button', { name: '이 폴더 용량 분석' })).toBeVisible()
  await background('폴더 삭제')
  await expect(page.locator('.toast--error')).toContainText('드라이브는')
  await app.shot('drive')
  // 큰 폴더를 계산하는 중에도 바로 옮겨 다니고, 떠나면 멈춘다.
  await foot().getByRole('button').click()
  await expect(pane().getByRole('button', { name: '그만두기' })).toBeVisible()
  await expect(total()).toContainText('세는 중')
  await app.shot('usage-counting')
  const started = Date.now()
  await app.file('Windows').dblclick()
  await expect(app.file('addins')).toBeVisible()
  console.log(`계산 중 폴더 이동 ${Date.now() - started}ms`)
  await pane().getByRole('button', { name: '그만두기' }).click()
  await expect(pane().getByRole('button', { name: '그만두기' })).toHaveCount(0)
})
