import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'

const MAIN_ERROR = '[main-error]'

/** 파일마다 따로 쓰는 앱 하나. 가짜 유튜브를 쓰므로 계정과 네트워크가 필요 없다. */
export class Harness {
  readonly root = mkdtempSync(join(tmpdir(), 'nemogrim-music-e2e-'))
  app!: ElectronApplication
  player!: Page
  library!: Page
  private readonly problems: string[] = []

  install(wide = true) {
    test.describe.configure({ mode: 'serial' })
    test.beforeAll(() => this.launch(wide))
    test.afterAll(async () => {
      if (this.app) await this.close()
      rmSync(this.root, { recursive: true, force: true })
    })
    test.afterEach(() => expect(this.problems.splice(0)).toEqual([]))
  }

  /** 보관함의 가장자리를 끌어 놓은 것처럼 크기를 바꾼다. */
  resizeLibrary = (width: number, height: number, edge = 'bottom-right') => this.app.evaluate(({ BrowserWindow, screen }, wanted) => {
    const library = BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('manager.html'))!
    const bounds = library.getBounds()
    const cursor = (x: number, y: number) => {
      screen.getCursorScreenPoint = () => ({ x, y })
      library.emit('will-resize', { preventDefault() {} }, bounds, { edge: wanted.edge })
    }
    cursor(0, 0)
    cursor(wanted.width - bounds.width, wanted.height - bounds.height)
    library.emit('resized')
  }, { width, height, edge })

  /** 두 창의 위치와 크기 */
  bounds = () => this.app.evaluate(({ BrowserWindow }) => {
    const find = (page: string) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes(page))!.getBounds()
    return { player: find('player.html'), library: find('manager.html') }
  })

  async launch(wide = true) {
    const { ELECTRON_RUN_AS_NODE: _unused, ...env } = process.env
    this.app = await electron.launch({
      args: [resolve(import.meta.dirname, '../..')],
      env: { ...env, NEMOGRIM_MUSIC_FAKE: '1', NEMOGRIM_MUSIC_DATA_DIR: join(this.root, 'data') } as Record<string, string>,
    })
    // 메인 프로세스 오류는 오류창을 띄우고 멈추므로, 대신 기록해서 실패로 처리한다.
    this.app.process().stderr?.on('data', (data: Buffer) => {
      if (data.includes(MAIN_ERROR)) this.problems.push(data.toString())
    })
    await this.app.evaluate((_electron, mark) => {
      for (const name of ['uncaughtException', 'unhandledRejection']) {
        process.on(name, (error: Error) => process.stderr.write(`${mark} ${error?.stack ?? error}\n`))
      }
    }, MAIN_ERROR)
    const page = async (name: string) => {
      await expect.poll(() => this.app.windows().some((window) => window.url().includes(name)), { timeout: 20_000 }).toBe(true)
      return this.app.windows().find((window) => window.url().includes(name))!
    }
    this.player = await page('player.html')
    this.library = await page('manager.html')
    for (const window of [this.player, this.library]) {
      window.on('pageerror', (error) => this.problems.push(error.message))
      window.on('console', (message) => {
        if (message.type() === 'error') this.problems.push(message.text())
      })
    }
    await expect(this.player.locator('.player')).toBeVisible()
    await expect(this.side('출근길')).toBeVisible()
    // 기본 폭은 플레이어와 같지만, 대부분의 테스트는 모든 열이 보이는 넓은 창에서 한다.
    if (wide) await this.resizeLibrary(1080, 640)
  }

  /** 사용자가 끄는 것처럼 플레이어 창을 닫고, 끝나는 동안 오류가 없었는지 본다. */
  async close() {
    const closed = this.app.waitForEvent('close')
    await this.app.evaluate(({ BrowserWindow }) => {
      const player = BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('player.html'))
      setTimeout(() => player?.close(), 0)
    })
    await closed
    expect(this.problems.splice(0)).toEqual([])
  }

  /** MUSIC_E2E_SHOTS 폴더를 지정하면 화면을 저장한다. */
  async shot(name: string, page: Page = this.library) {
    const folder = process.env.MUSIC_E2E_SHOTS
    if (folder) await page.screenshot({ path: join(folder, `${name}.png`) })
  }

  side = (name: string) => this.library.locator('.side__item').filter({ has: this.library.getByText(name, { exact: true }) })
  rows = () => this.library.getByRole('row')
  row = (title: string) => this.rows().filter({ has: this.library.getByText(title, { exact: true }) })
  titles = () => this.library.locator('.row__title > span').allTextContents()

  async open(name: string) {
    await this.side(name).click()
    await expect(this.library.locator('.tracks__head h2, .stats h2')).toHaveText(name === '재생 대기열' ? '재생 대기열' : name)
  }

  /** 아래쪽 ADD, REM 등의 메뉴에서 고른다. */
  async menu(button: string, item: string | RegExp) {
    await this.library.locator('.tracks__foot').getByRole('button', { name: button, exact: true }).click()
    await this.library.locator('.menu').getByRole(/^(정렬)$/.test(button) ? 'menuitemradio' : 'menuitem', { name: item }).click()
  }

  status = () => this.player.evaluate(async () => {
    const { state, progress } = await window.api.getPlayer()
    return { status: state.status, title: state.queue.find((item) => item.key === state.currentKey)?.track.title ?? null, queue: state.queue.length, positionMs: progress.positionMs }
  })
}
