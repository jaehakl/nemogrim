import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import type { Song } from '@shared/song'

/** 파일마다 따로 쓰는 앱 하나. 데이터 폴더가 달라 동시에 여러 개를 띄울 수 있다. */
export class Harness {
  readonly root = mkdtempSync(join(tmpdir(), 'nemogrim-score-e2e-'))
  readonly files = join(this.root, 'files')
  app!: ElectronApplication
  page!: Page
  /** 일부러 오류를 낸 테스트가 비운다. */
  readonly problems: string[] = []

  constructor(private readonly env: Record<string, string> = {}) {
    mkdirSync(this.files)
  }

  install() {
    test.describe.configure({ mode: 'serial' })
    test.beforeAll(() => this.launch())
    test.afterAll(async () => {
      // 실패한 테스트가 작업을 남겼으면 종료 확인 창에서 멈추지 않게 한다.
      await this.app?.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1 })
      await this.app?.close()
      rmSync(this.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    })
    test.afterEach(() => expect(this.problems.splice(0)).toEqual([]))
  }

  async launch() {
    const { ELECTRON_RUN_AS_NODE: _unused, HF_TOKEN: _token, ...env } = process.env
    // SCORE_E2E_EXE를 지정하면 배포본을 시험한다.
    const executablePath = process.env.SCORE_E2E_EXE
    this.app = await electron.launch({
      ...(executablePath ? { executablePath } : { args: [resolve(import.meta.dirname, '../..')] }),
      env: { ...env, NEMOGRIM_SCORE_DATA_DIR: join(this.root, 'data'), HF_HOME: join(this.root, 'hf'), ...this.env } as Record<string, string>,
    })
    this.page = await this.app.firstWindow()
    this.page.on('pageerror', (error) => this.problems.push(error.message))
    this.page.on('console', (message) => {
      if (message.type() === 'error') this.problems.push(message.text())
    })
    await expect(this.page.locator('.toolbar')).toBeVisible({ timeout: 20_000 })
  }

  async relaunch() {
    await this.app.close()
    await this.launch()
  }

  /** SCORE_E2E_SHOTS 폴더를 지정하면 화면을 저장한다. */
  async shot(name: string) {
    const folder = process.env.SCORE_E2E_SHOTS
    if (folder) await this.page.screenshot({ path: join(folder, `${name}.png`) })
  }

  /** 다음 열기 창이 이 파일들을 고른 것처럼 답하게 한다. */
  choose(...paths: string[]) {
    return this.app.evaluate(({ dialog }, files) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: files })
    }, paths)
  }

  /** 내보내기 창으로 저장하고 만들어진 파일의 경로를 돌려준다. */
  async export(kind: string, file: string) {
    const path = join(this.files, file)
    await this.app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath })
    }, path)
    await this.page.getByRole('button', { name: '내보내기' }).click()
    await this.page.getByRole('radio', { name: new RegExp(`^${kind}`) }).check()
    await this.page.getByRole('button', { name: '저장할 위치 고르기…' }).click()
    await expect(this.page.getByText(`저장했습니다: ${file}`)).toBeVisible({ timeout: 60_000 })
    return path
  }

  /** DB에 저장된 곡. 자동 저장이 끝난 상태를 확인할 때 쓴다. */
  saved(): Promise<Song> {
    return this.page.evaluate(async () => (await window.api.readSong((await window.api.listSongs())[0].id)).song)
  }

  async notes() {
    return (await this.saved()).tracks.flatMap((track) => track.notes)
  }
}
