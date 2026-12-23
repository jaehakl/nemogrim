import { mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { Harness } from './harness'

const app = new Harness()
test.beforeAll(() => app.start())
test.afterAll(() => app.stop())
test.afterEach(() => expect(app.problems.splice(0)).toEqual([]))

const names = () => app.page.locator('.tab > span').allTextContents()
const pins = () => app.page.locator('.favorites .branch__name').allTextContents()

test('탭마다 폴더, 선택, 거르기를 따로 가진다', async () => {
  const { page } = app
  await app.open('가 메모.txt')
  await app.file('하위 폴더').click({ button: 'middle' })
  await expect.poll(names).toEqual(['시험 폴더', '하위 폴더'])
  await page.getByLabel('이름으로 거르기').fill('메모')
  await page.keyboard.press('Control+Tab')
  await expect(app.file('안쪽.txt')).toBeVisible()
  await expect(page.getByLabel('이름으로 거르기')).toHaveValue('')
  await app.open('안쪽.txt')
  await page.keyboard.press('Control+1')
  await expect(page.locator('.preview__name')).toHaveText('가 메모.txt')
  await expect(page.getByLabel('이름으로 거르기')).toHaveValue('메모')
  await page.getByLabel('이름으로 거르기').fill('')
  await app.shot('tabs')

  await page.keyboard.press('Control+t')
  await expect.poll(names).toEqual(['시험 폴더', '내 PC', '하위 폴더'])
  await page.keyboard.press('Control+w')
  await app.tab('하위 폴더').click({ button: 'middle' })
  await expect.poll(names).toEqual(['시험 폴더'])
  await page.keyboard.press('Control+Shift+t')
  await expect.poll(names).toHaveLength(2)
})

test('탭을 끌어 순서를 바꾼다', async () => {
  const { page } = app
  const before = await names()
  const [first, second] = [(await page.locator('.tab').first().boundingBox())!, (await page.locator('.tab').nth(1).boundingBox())!]
  await page.mouse.move(first.x + 20, first.y + 10)
  await page.mouse.down()
  await page.mouse.move(second.x + second.width - 5, second.y + 10, { steps: 8 })
  await page.mouse.up()
  await expect.poll(names).toEqual([...before].reverse())
})

test('즐겨찾기를 고정하고, 이름을 바꾸고, 다시 켜도 남는다', async () => {
  const { page } = app
  await app.tab('시험 폴더').click()
  await page.getByRole('button', { name: '즐겨찾기', exact: true }).click()
  await app.tab('하위 폴더').click()
  await page.getByRole('button', { name: '즐겨찾기', exact: true }).click()
  await expect.poll(pins).toEqual(['시험 폴더', '하위 폴더'])
  await page.locator('.favorites .branch').nth(1).click({ button: 'right' })
  await app.shot('favorite-menu')
  await page.getByRole('menuitem', { name: '표시 이름 바꾸기' }).click()
  await page.getByLabel('즐겨찾기 이름').fill('내 별명')
  await page.keyboard.press('Enter')
  await expect.poll(pins).toEqual(['시험 폴더', '내 별명'])

  const tabs = await names()
  app.requestClose()
  await app.exited()
  mkdirSync(join(app.files, '받은 폴더'))
  await app.launch([])
  await expect.poll(names).toEqual(tabs)
  await expect(app.tab('하위 폴더')).toHaveAttribute('aria-selected', 'true')
  await expect.poll(pins).toEqual(['시험 폴더', '내 별명'])
  // 밖에서 이름을 바꾼 폴더는 흐리게 남는다.
  renameSync(join(app.files, '하위 폴더'), join(app.files, '다른 이름'))
  await page.evaluate(() => 0).catch(() => undefined)
  await app.page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(app.page.locator('.favorites .branch--faded')).toHaveText('내 별명')
  app.problems.length = 0
})
