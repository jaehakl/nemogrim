import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'

const MAIN_ERROR = '[main-error]'

/** 파일마다 따로 쓰는 앱 하나. 가짜 유튜브를 쓰므로 계정과 네트워크가 필요 없다. */
export class Harness {
  readonly root = mkdtempSync(join(tmpdir(), 'nemogrim-music-e2e-'))
  app!: ElectronApplication
  page!: Page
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

  bounds = () => this.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds())

  async resize(width: number, height: number) {
    await this.app.evaluate(({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0]
      win.setSize(size.width, size.height)
      // setSize는 사용자가 창 가장자리를 놓을 때의 이벤트를 보내지 않는다.
      win.emit('resized')
    }, { width, height })
  }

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
    this.page = await this.app.firstWindow()
    this.page.on('pageerror', (error) => this.problems.push(error.message))
    this.page.on('console', (message) => {
      if (message.type() === 'error') this.problems.push(message.text())
    })
    await expect(this.page.locator('.player')).toBeVisible()
    await expect(this.side('출근길')).toBeAttached()
    if (wide) await this.resize(1080, 808)
  }

  /** 사용자가 끄는 것처럼 플레이어 창을 닫고, 끝나는 동안 오류가 없었는지 본다. */
  async close() {
    const closed = this.app.waitForEvent('close')
    await this.app.evaluate(({ BrowserWindow }) => {
      const [window] = BrowserWindow.getAllWindows()
      setTimeout(() => window.close(), 0)
    })
    await closed
    expect(this.problems.splice(0)).toEqual([])
  }

  /** MUSIC_E2E_SHOTS 폴더를 지정하면 화면을 저장한다. */
  async shot(name: string) {
    const folder = process.env.MUSIC_E2E_SHOTS
    if (folder) await this.page.screenshot({ path: join(folder, `${name}.png`) })
  }

  side = (name: string) => this.page.locator('.side__item').filter({ has: this.page.getByText(name, { exact: true }) })
  rows = () => this.page.getByRole('row')
  row = (title: string) => this.rows().filter({ has: this.page.getByText(title, { exact: true }) })
  titles = () => this.page.locator('.row__title > span').allTextContents()

  async open(name: string) {
    await this.side(name).click()
    await expect(this.page.locator('.tracks__head h2, .stats h2')).toHaveText(name === '재생 대기열' ? '재생 대기열' : name)
  }

  /** 아래쪽 ADD, REM 등의 메뉴에서 고른다. */
  async menu(button: string, item: string | RegExp) {
    await this.page.locator('.tracks__foot').getByRole('button', { name: button, exact: true }).click()
    await this.page.locator('.menu').getByRole(/^(정렬)$/.test(button) ? 'menuitemradio' : 'menuitem', { name: item }).click()
  }

  status = () => this.page.evaluate(async () => {
    const { state, progress } = await window.api.getPlayer()
    return { status: state.status, title: state.queue.find((item) => item.key === state.currentKey)?.track.title ?? null, queue: state.queue.length, positionMs: progress.positionMs }
  })
}
