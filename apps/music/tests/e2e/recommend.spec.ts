import { expect, test } from '@playwright/test'
import { Harness } from './harness'

const h = new Harness()
h.install()

const auto = () => h.page.getByRole('button', { name: '추천 이어 듣기' })
const skipToEnd = () => h.page.evaluate(async () => {
  const { progress } = await window.api.getPlayer()
  await window.api.seek(progress.durationMs)
})

test('대기열이 끝나면 추천곡을 이어서 재생하고 재생 기록에 남긴다', async () => {
  await h.open('밤 산책')
  await h.row('Harbor Lights').dblclick()
  await expect.poll(async () => (await h.status()).title).toBe('Harbor Lights')
  await expect(auto()).toHaveAttribute('aria-pressed', 'false')
  await auto().click()
  await expect(auto()).toHaveAttribute('aria-pressed', 'true')
  await h.open('재생 대기열')
  await expect(h.row('추천곡 1-1').getByText('추천', { exact: true })).toBeVisible()
  await expect(h.row('Harbor Lights').getByText('추천', { exact: true })).toHaveCount(0)
  await skipToEnd()
  await expect.poll(async () => (await h.status()).title).toBe('추천곡 1-1')
  await h.shot('auto-queue')
  await h.page.keyboard.press('b')
  await expect.poll(async () => (await h.status()).title).toBe('추천곡 1-2')

  await h.open('재생 기록')
  await expect.poll(h.titles).toEqual(['추천곡 1-2', '추천곡 1-1', 'Harbor Lights'])
  await h.page.getByRole('button', { name: '추천곡', exact: true }).click()
  await expect.poll(h.titles).toEqual(['추천곡 1-2', '추천곡 1-1'])
  await h.shot('history')
})

test('추천으로만 들은 곡은 재생목록에 담아야 모든 곡에 나타난다', async () => {
  await h.open('모든 곡')
  await expect(h.row('추천곡 1-1')).toHaveCount(0)
  await h.open('재생 기록')
  await h.row('추천곡 1-1').click()
  await h.menu('추가', /재생목록에 추가/)
  await h.page.locator('.picker').getByRole('button', { name: /출근길/ }).click()
  await expect(h.side('출근길').locator('small')).toHaveText('7')
  await h.open('모든 곡')
  await expect(h.row('추천곡 1-1')).toHaveCount(1)
  await expect(h.row('추천곡 1-2')).toHaveCount(0)
})

test('고른 곡에서 추천을 시작한다', async () => {
  await h.open('출근길')
  await h.row('Paper Boats').click()
  await h.menu('추가', '이 곡으로 추천 재생')
  await expect(h.page.locator('.tracks__head h2')).toHaveText('재생 대기열')
  await expect.poll(async () => (await h.titles()).slice(0, 2)).toEqual(['Paper Boats', '추천곡 1-1'])
  expect((await h.status()).title).toBe('Paper Boats')
})

test('추천 고르기 창에서 분위기를 고르고 믹스를 재생한다', async () => {
  const dialog = h.page.getByRole('dialog', { name: '추천 고르기' })
  await h.page.getByRole('button', { name: '추천 고르기' }).click()
  await expect(dialog.getByRole('button', { name: /내 믹스 1/ })).toBeVisible()
  await h.shot('home')
  await expect(dialog.getByRole('button', { name: /내 믹스 8/ })).toHaveCount(0)
  await dialog.getByRole('button', { name: '8개 모두 보기' }).click()
  await expect(dialog.getByRole('button', { name: /내 믹스 8/ })).toBeVisible()
  await dialog.getByRole('button', { name: '운동', exact: true }).click()
  await dialog.getByRole('button', { name: /운동 내 믹스 2/ }).click()
  await expect(dialog).toHaveCount(0)
  await expect(h.page.locator('.tracks__head h2')).toHaveText('재생 대기열')
  await expect.poll(async () => (await h.status()).title).toBe('추천곡 1-1')

  // 접힌 플레이어의 메뉴에서도 보관함을 펼쳐 연다.
  await h.page.getByRole('button', { name: '보관함 접기' }).click()
  await h.page.getByRole('button', { name: '메뉴' }).click()
  await h.page.getByRole('menuitem', { name: '추천 고르기…' }).click()
  await dialog.getByRole('button', { name: /친구의 목록/ }).click()
  await expect(dialog).toHaveCount(0)
  await expect.poll(async () => (await h.status()).queue).toBeGreaterThanOrEqual(2)
  expect((await h.titles()).slice(0, 2)).toEqual(['Harbor Lights', '여름의 끝'])
})

test('좁은 창에서도 넘치지 않고, 다시 켜도 설정이 남는다', async () => {
  await h.resize(420, 768)
  const overflow = () => h.page.evaluate(() => [...document.querySelectorAll('.player, .player__bottom, .manager, .tracks, .tracks__head, .tracks__foot, .modal, .home, .home__filters')]
    .filter((element) => element.scrollWidth > element.clientWidth + 1).map((element) => element.className))
  await h.open('재생 기록')
  await h.shot('narrow-history')
  expect(await overflow()).toEqual([])
  await h.page.getByRole('button', { name: '추천 고르기' }).click()
  await expect(h.page.getByRole('button', { name: /내 믹스 1/ })).toBeVisible()
  await h.shot('narrow-home')
  expect(await overflow()).toEqual([])
  await h.page.keyboard.press('Escape')
  await h.close()
  await h.launch()
  await expect(auto()).toHaveAttribute('aria-pressed', 'true')
  await h.open('재생 대기열')
  await expect(h.row('추천곡 1-1').getByText('추천', { exact: true })).toBeVisible()
})
