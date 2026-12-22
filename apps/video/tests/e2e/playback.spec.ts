import { copyFileSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { Harness } from './harness'

const h = new Harness()
h.install({ importSamples: true })

test('변환이 필요한 형식도 재생되고 먼 위치로 탐색된다', async () => {
  for (const title of ['xvid', 'ac3', 'old', 'tv']) {
    const previous = (await h.video()).src
    await h.item(title).click()
    // 새 화면이 준비될 때까지는 이전 화면이 남아 있다.
    await expect.poll(async () => (await h.video()).src, { message: title, timeout: 15_000 }).not.toBe(previous)
    await expect.poll(async () => (await h.video()).time, { message: title }).toBeGreaterThan(0.2)
    const state = await h.video()
    expect(state.paused).toBe(false)
    expect(state.src).toMatch(/^blob:/)
    expect(state.width).toBeGreaterThan(0)
  }
  await h.item('xvid').click()
  await h.seekTo('0:09')
  await expect.poll(async () => (await h.video()).time).toBeCloseTo(9, 1)
  await expect.poll(async () => (await h.video()).ready).toBeGreaterThanOrEqual(2)
  await h.page.keyboard.press('Space')
  await expect.poll(async () => (await h.video()).time).toBeGreaterThan(9.3)
  await h.seekTo('0:01')
  await h.page.keyboard.press('Space')
  await expect.poll(async () => (await h.video()).time).toBeGreaterThan(1.2)
  await h.item('song').click()
  await expect.poll(async () => (await h.video()).time).toBeGreaterThan(0.2)
  await expect(h.page.locator('.stage__audio')).toBeVisible()
  await h.item('broken').click()
  await expect(h.page.locator('.stage__message')).toContainText('열 수 없는 파일')
})

test('이전 화면이 없을 때 멈춘 채 탐색해도 화면이 나온다', async () => {
  // 바로 앞 테스트에서 열 수 없는 파일을 눌러 두 `<video>`가 모두 비어 있다.
  await h.item('direct').click()
  await h.page.keyboard.press('Space')
  await h.seekTo('0:04')
  await expect.poll(() => h.page.evaluate(() => {
    const video = [...document.querySelectorAll('video')].find((element) => element.style.visibility === 'visible')!
    return [video.videoWidth, Math.round(video.currentTime)]
  })).toEqual([1280, 4])
  await h.shot('10-paused-seek')
})

test('음성 트랙과 내장 자막을 고르고 화면을 저장한다', async () => {
  await h.open('multi')
  expect((await h.video()).src).toContain('/raw/')
  await h.page.getByRole('button', { name: '음성 트랙' }).click()
  await h.page.getByRole('menuitemradio').nth(1).click()
  await expect.poll(async () => (await h.video()).src).toMatch(/^blob:/)
  await expect.poll(async () => (await h.video()).time).toBeGreaterThan(0.5)
  await h.page.getByRole('button', { name: '자막', exact: true }).click()
  await h.page.getByRole('menuitemradio', { name: '내장 1' }).click()
  await expect(h.page.locator('.subtitle')).toHaveText('내장 자막')
  await h.page.keyboard.press('v')
  await expect(h.page.locator('.subtitle')).toHaveCount(0)
  await h.page.keyboard.press(']')
  await expect.poll(async () => (await h.video()).rate).toBe(1.25)
  await h.page.keyboard.press('Backspace')

  await h.app.evaluate(({ app }, folder) => app.setPath('pictures', folder), h.root)
  await h.page.keyboard.press('c')
  await expect(h.page.locator('.toast').filter({ hasText: '화면을 저장했습니다' })).toBeVisible()
  expect(existsSync(join(h.root, 'Nemogrim Video'))).toBe(true)
})

test('구간을 반복한다', async () => {
  await h.open('direct')
  await h.page.keyboard.press('Space')
  await h.seekTo('0:02')
  await h.page.keyboard.press('i')
  await h.seekTo('0:03')
  await h.page.keyboard.press('o')
  for (let count = 0; count < 3; count += 1) await h.page.keyboard.press('r')
  await expect(h.page.getByRole('button', { name: '반복 방식' })).toHaveText('구간')
  await h.page.keyboard.press('Home')
  await h.seekTo('0:02.5')
  await h.page.keyboard.press('Space')
  await h.page.waitForTimeout(2200)
  const { time, paused } = await h.video()
  expect(paused).toBe(false)
  expect(time).toBeGreaterThan(1.9)
  expect(time).toBeLessThan(3.1)
})

test('사라진 파일을 표시하고 새 위치를 지정하면 다시 재생된다', async () => {
  const moved = join(h.root, 'moved.webm')
  copyFileSync(join(h.media, 'sub', 'web.webm'), moved)
  rmSync(join(h.media, 'sub', 'web.webm'))
  await h.item('web').click()
  await expect(h.page.locator('.stage__message')).toContainText('원본 파일을 찾을 수 없습니다')
  await expect(h.item('web')).toContainText('파일 없음')
  await h.app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, moved)
  await h.item('web').click({ button: 'right' })
  await h.page.getByRole('menuitem', { name: '파일 위치 다시 지정…' }).click()
  await expect(h.item('web')).not.toContainText('파일 없음')
  await h.item('web').click()
  await expect.poll(async () => (await h.video()).time).toBeGreaterThan(0.2)
  await expect(h.page.locator('.stage__message')).toHaveCount(0)
  // 파일이 없어서 실패한 것을 재생 방식 문제로 기록하면 안 된다.
  expect((await h.video()).src).toContain('/raw/')
})
