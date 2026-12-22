import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { Harness } from './harness'

const h = new Harness()
h.install({ importSamples: true })

test('즐겨찾기를 준비한다', async () => {
  await h.page.evaluate(async () => {
    const { videos } = await window.api.getLibrary()
    const video = videos.find((item) => item.fileName === 'direct.mp4')!
    await window.api.updateVideo(video.id, { title: '첫 번째 영상' })
    await window.api.createFavorite({ videoId: video.id, startMs: 2000, endMs: 4000, title: '좋은 장면', description: '', tags: [] })
  })
  await expect(h.item('첫 번째 영상')).toBeVisible()
})

test('여러 영상의 구간을 이어붙여 편집 영상을 만들고 끊김 없이 재생한다', async () => {
  await h.tab('원본 영상')
  await h.item('첫 번째 영상').click()
  await h.page.keyboard.press('Space')
  await h.seekTo('0:05')
  await h.page.keyboard.press('i')
  await h.seekTo('0:07')
  await h.page.keyboard.press('o')
  await h.page.keyboard.press('e')
  await expect(h.page.locator('.clip')).toHaveCount(1)

  await h.item('xvid').click()
  await h.seekTo('0:03')
  await h.page.keyboard.press('i')
  await h.seekTo('0:05')
  await h.page.keyboard.press('o')
  await h.page.keyboard.press('e')
  await expect(h.page.locator('.clip')).toHaveCount(2)
  await expect(h.page.locator('.clip').nth(1)).toContainText('xvid')

  await h.tab('즐겨찾기')
  await h.item('좋은 장면').dragTo(h.page.locator('.timeline__track'), { targetPosition: { x: 26, y: 30 } })
  await expect(h.page.locator('.clip')).toHaveCount(3)
  await expect(h.page.locator('.clip').first()).toContainText('00:02.000')

  // 2초(원본 2~4) + 2초(원본 5~7) + 2초(xvid 3~5)
  await h.page.getByRole('button', { name: '편집 결과 보기' }).click()
  await h.seekTo('0:01.5')
  await expect.poll(async () => (await h.video()).time).toBeCloseTo(3.5, 1)
  await h.page.waitForTimeout(700)
  await h.shot('05-editor')
  // 경계를 지나는 동안 실제로 걸린 시간과 타임라인이 나아간 시간을 비교한다.
  const started = Date.now()
  await h.page.keyboard.press('Space')
  await expect.poll(() => h.position(), { timeout: 15_000, intervals: [50] }).toBe(6)
  const elapsed = (Date.now() - started) / 1000
  expect(elapsed).toBeGreaterThan(3.8)
  expect(elapsed).toBeLessThan(6)
})

test('클립이 바뀔 때 멈추는 시간이 짧다', async () => {
  await h.seekTo('0:00')
  await h.page.waitForTimeout(800)
  await h.page.keyboard.press('Space')
  // 화면 갱신마다 타임라인이 나아갔는지 기록해 가장 길게 멈춘 시간을 잰다.
  const longest = await h.page.evaluate(() => new Promise<number>((resolve) => {
    const slider = document.querySelector('.seekbar__fill') as HTMLElement
    let last = slider.style.width
    let since = performance.now()
    let worst = 0
    const began = since
    const tick = () => {
      const now = performance.now()
      if (slider.style.width !== last) {
        if (now - began > 500) worst = Math.max(worst, now - since)
        last = slider.style.width
        since = now
      }
      if (last === '100%' || now - began > 12_000) resolve(worst)
      else requestAnimationFrame(tick)
    }
    tick()
  }))
  console.log(`      가장 긴 멈춤: ${Math.round(longest)}ms`)
  expect(longest).toBeLessThan(250)
})

test('클립을 나누고 지우고 다듬고 옮긴 뒤 실행 취소한다', async () => {
  await h.seekTo('0:01')
  await h.page.keyboard.press('s')
  await expect(h.page.locator('.clip')).toHaveCount(4)
  await h.page.keyboard.press('Control+z')
  await expect(h.page.locator('.clip')).toHaveCount(3)
  await h.page.keyboard.press('Control+y')
  await expect(h.page.locator('.clip')).toHaveCount(4)

  await h.page.locator('.clip').first().click()
  await h.page.keyboard.press('Delete')
  await expect(h.page.locator('.clip')).toHaveCount(3)

  // 마지막 클립을 맨 앞으로 옮긴다.
  const [first, last] = [await h.page.locator('.clip').first().boundingBox(), await h.page.locator('.clip').last().boundingBox()]
  await h.page.mouse.move(last!.x + last!.width / 2, last!.y + 20)
  await h.page.mouse.down()
  await h.page.mouse.move(first!.x + 60, first!.y + 20, { steps: 8 })
  await h.page.mouse.move(first!.x + 4, first!.y + 20, { steps: 4 })
  await h.shot('06-drag')
  await h.page.mouse.up()
  await expect(h.page.locator('.clip').first()).toContainText('xvid')

  // 끝 손잡이를 왼쪽으로 끌면 짧아진다.
  const handle = (await h.page.locator('.clip').first().locator('.clip__handle--end').boundingBox())!
  await h.page.mouse.move(handle.x + 4, handle.y + 20)
  await h.page.mouse.down()
  await h.page.mouse.move(handle.x - 60, handle.y + 20, { steps: 8 })
  await h.page.mouse.up()
  await expect(h.page.locator('.clip__length').first()).toHaveText(/^00:01\./)
  await h.page.getByLabel('클립 끝').fill('0:04.5')
  await h.page.keyboard.press('Enter')
  await expect(h.page.locator('.clip__length').first()).toHaveText('00:01.500')
  await expect(h.page.locator('.timeline__tools')).toContainText('클립 3개 · 0:04')
})

test('다시 시작해도 남아 있고 MP4로 내보낸다', async () => {
  await h.app.close()
  await h.launch()
  await h.item('새 편집 1').click()
  await expect(h.page.locator('.clip')).toHaveCount(3)
  await expect(h.page.locator('.clip__length').first()).toHaveText('00:01.500')

  const output = join(h.root, '내 영상.mp4')
  await h.app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath })
  }, output)
  await h.page.getByRole('button', { name: '내보내기' }).click()
  await h.page.getByRole('button', { name: '저장 위치 선택…' }).click()
  await expect(h.page.locator('.export-job--done')).toBeVisible({ timeout: 40_000 })
  await h.shot('07-exported')
  expect(existsSync(output)).toBe(true)
  const duration = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', output]).toString())
  expect(duration).toBeCloseTo(4.5, 1)
})

test('미니 창과 전체화면을 오간다', async () => {
  const size = () => h.app.evaluate(({ BrowserWindow }) => {
    const [window] = BrowserWindow.getAllWindows()
    return { width: window.getBounds().width, top: window.isAlwaysOnTop(), full: window.isFullScreen() }
  })
  const before = await size()
  await h.page.keyboard.press('t')
  await expect.poll(async () => (await size()).top).toBe(true)
  await h.shot('08-mini')
  await h.page.keyboard.press('t')
  await expect.poll(size).toEqual({ width: before.width, top: false, full: false })
  await h.page.keyboard.press('f')
  await expect.poll(async () => (await size()).full).toBe(true)
  await expect(h.page.locator('.library')).toHaveCount(0)
  await h.page.keyboard.press('Escape')
  await expect.poll(async () => (await size()).full).toBe(false)
  await expect(h.page.locator('.library')).toBeVisible()
  await h.page.keyboard.press('Shift+Slash')
  await expect(h.page.locator('.shortcut-help')).toBeVisible()
  await h.shot('09-help')
})
