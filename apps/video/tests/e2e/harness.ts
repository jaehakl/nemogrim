import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { createSamples } from '../samples'

/** 파일마다 따로 쓰는 앱 하나. 데이터 폴더가 달라 동시에 여러 개를 띄울 수 있다. */
export class Harness {
  readonly root = mkdtempSync(join(tmpdir(), 'nemogrim-video-e2e-'))
  readonly media = join(this.root, 'media')
  app!: ElectronApplication
  page!: Page
  private readonly problems: string[] = []

  /** 샘플을 만들고 앱을 띄우도록 테스트 파일에 등록한다. import가 true면 샘플 폴더까지 추가한다. */
  install(options: { importSamples: boolean }) {
    test.describe.configure({ mode: 'serial' })
    test.beforeAll(async () => {
      await createSamples(this.media)
      await this.launch()
      if (!options.importSamples) return
      await this.page.evaluate((folder) => window.api.addPaths([folder]), this.media)
      await this.tab('원본 영상')
      await expect(this.page.locator('.item').first()).toBeVisible()
      await expect(this.page.getByText('분석 중')).toHaveCount(0, { timeout: 20_000 })
    })
    test.afterAll(async () => {
      await this.app?.close()
      rmSync(this.root, { recursive: true, force: true })
    })
    test.afterEach(() => expect(this.problems.splice(0)).toEqual([]))
  }

  async launch() {
    const { ELECTRON_RUN_AS_NODE: _unused, ...env } = process.env
    this.app = await electron.launch({
      args: [resolve(import.meta.dirname, '../..')],
      env: { ...env, NEMOGRIM_VIDEO_DATA_DIR: join(this.root, 'data') } as Record<string, string>,
    })
    this.page = await this.app.firstWindow()
    this.page.on('pageerror', (error) => this.problems.push(error.message))
    this.page.on('console', (message) => {
      // 화면이 없는 음성 파일의 썸네일 404는 정상이다.
      if (message.type() === 'error' && !message.text().includes('404')) this.problems.push(message.text())
    })
    await expect(this.page.locator('.library')).toBeVisible({ timeout: 20_000 })
  }

  /** VIDEO_E2E_SHOTS 폴더를 지정하면 화면을 저장한다. */
  async shot(name: string) {
    const folder = process.env.VIDEO_E2E_SHOTS
    if (folder) await this.page.screenshot({ path: join(folder, `${name}.png`) })
  }

  tab(name: string) {
    return this.page.locator('.library .tabs').getByRole('tab', { name }).click()
  }

  item(title: string) {
    return this.page.locator('.item').filter({ has: this.page.getByText(title, { exact: true }) }).first()
  }

  /** 지금 보이는 `<video>`의 상태. */
  video() {
    return this.page.evaluate(() => {
      const video = [...document.querySelectorAll('video')].find((element) => element.style.visibility === 'visible')!
      return { time: video.currentTime, paused: video.paused, width: video.videoWidth, src: video.currentSrc, ready: video.readyState, rate: video.playbackRate }
    })
  }

  async position() {
    return Number(await this.page.getByRole('slider', { name: '재생 위치' }).getAttribute('aria-valuenow'))
  }

  async seekTo(time: string) {
    await this.page.locator('button.time').click()
    await this.page.getByLabel('이동할 시각').fill(time)
    await this.page.keyboard.press('Enter')
  }

  /** 항목을 열고 새 화면이 나올 때까지 기다린다. */
  async open(title: string) {
    const previous = (await this.video()).src
    await this.item(title).click()
    await expect.poll(async () => (await this.video()).src, { message: title, timeout: 15_000 }).not.toBe(previous)
    await expect.poll(async () => (await this.video()).time, { message: title, timeout: 10_000 }).toBeGreaterThan(0.1)
  }
}
