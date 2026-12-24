import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, parse, resolve } from 'node:path'
import { chromium, expect, type Browser, type Page } from '@playwright/test'
import { createSamples } from './samples'

export const EXE = resolve(import.meta.dirname, '../../src-tauri/target/release/nemogrim-file.exe')

const freePort = () => new Promise<number>((done) => {
  const server = createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address() as { port: number }
    server.close(() => done(port))
  })
})

/** 이 시험이 휴지통에 넣은 것만 지운다. `$I…` 파일에 원래 경로가 적혀 있다. */
function cleanRecycleBin(root: string): void {
  const bin = join(parse(root).root, '$Recycle.Bin')
  const list = (folder: string) => {
    try {
      return readdirSync(folder)
    } catch {
      return []
    }
  }
  for (const folder of list(bin).map((name) => join(bin, name))) {
    for (const name of list(folder).filter((each) => each.startsWith('$I'))) {
      if (!readFileSync(join(folder, name)).includes(Buffer.from(root, 'utf16le'))) continue
      rmSync(join(folder, `$R${name.slice(2)}`), { recursive: true, force: true })
      rmSync(join(folder, name), { force: true })
    }
  }
}

/** 실제 앱을 띄우고 WebView2의 디버깅 포트로 조작한다. 데이터 폴더는 따로 쓴다. */
export class Harness {
  root = ''
  files = ''
  readonly problems: string[] = []
  process!: ChildProcess
  /** 다른 폴더에 복사한 실행 파일. 있으면 데이터 폴더를 정해 주지 않으므로 env로 LOCALAPPDATA를 바꿔야 한다. */
  copy: string | null = null
  env: NodeJS.ProcessEnv = {}
  page!: Page
  private browser!: Browser
  private port = 0
  /** 앱이 스스로 다시 켜지면 처음 띄운 프로세스와 달라진다. */
  pid = 0

  async start(): Promise<void> {
    this.root = mkdtempSync(join(tmpdir(), 'nemogrim-file-app-'))
    this.files = join(this.root, '시험 폴더')
    createSamples(this.files)
    await this.launch()
  }

  async launch(args = [this.files]): Promise<void> {
    const port = this.port = await freePort()
    this.process = spawn(this.copy ?? EXE, args, {
      env: { ...process.env, NEMOGRIM_FILE_DATA_DIR: this.copy ? undefined : join(this.root, 'data'), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`, ...this.env },
    })
    this.pid = this.process.pid!
    await this.connect()
  }

  /** 다시 켜진 앱에 붙는다. 디버깅 포트는 물려받는다. */
  async restarted(): Promise<void> {
    await this.exited()
    const query = `@(Get-CimInstance Win32_Process -Filter "Name='nemogrim-file.exe'" | Where-Object { $_.ParentProcessId -eq ${this.pid} -and $_.CommandLine -notlike '*--host=*' }).ProcessId`
    let found = 0
    await expect.poll(() => (found = Number(execFileSync('powershell', ['-NoProfile', '-Command', query], { encoding: 'utf8' }))), { timeout: 15_000 }).toBeGreaterThan(0)
    this.pid = found
    await this.connect()
  }

  private running(): boolean {
    try {
      return Boolean(this.pid) && process.kill(this.pid, 0)
    } catch {
      return false
    }
  }

  private async connect(): Promise<void> {
    const { port } = this
    await expect.poll(async () => {
      this.browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null!)
      return Boolean(this.browser?.contexts()[0]?.pages()[0])
    }, { timeout: 20_000 }).toBe(true)
    this.page = this.browser.contexts()[0]!.pages()[0]!
    this.page.on('pageerror', (error) => this.problems.push(error.message))
    this.page.on('console', (message) => message.type() === 'error' && this.problems.push(`${message.text()} ${decodeURIComponent(message.location().url)}`))
    await expect(this.page.getByRole('option').first(), this.problems.join('\n')).toBeVisible({ timeout: 10_000 })
  }

  /** 사용자가 닫을 때와 같게 창 닫기를 보낸다. */
  requestClose(): void {
    execFileSync('taskkill', ['/pid', String(this.pid)], { stdio: 'ignore' })
  }

  async exited(): Promise<void> {
    await expect.poll(() => this.running(), { timeout: 10_000 }).toBe(false)
    await this.browser.close().catch(() => undefined)
  }

  async stop(): Promise<void> {
    await this.browser?.close().catch(() => undefined)
    if (this.running()) {
      this.requestClose()
      for (let wait = 0; wait < 80 && this.running(); wait += 1) await new Promise((done) => setTimeout(done, 100))
      if (this.running()) process.kill(this.pid)
    }
    // WebView2가 파일을 놓을 때까지 조금 걸린다. Node의 maxRetries는 EPERM일 때 다시 시도하지 않는다.
    for (let attempt = 0; ; attempt += 1) {
      try {
        rmSync(this.root, { recursive: true, force: true })
        return cleanRecycleBin(this.root)
      } catch (error) {
        if (attempt === 60) throw error
        await new Promise((done) => setTimeout(done, 250))
      }
    }
  }

  file(name: string) {
    return this.page.getByRole('option').filter({ has: this.page.getByText(name, { exact: true }) })
  }

  exists = (...names: string[]) => existsSync(join(this.files, ...names))
  /** 앱이 막 바꿔 쓰는 순간에는 잠깐 열리지 않는다. */
  read = (...names: string[]) => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return readFileSync(join(this.files, ...names), 'utf8')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EBUSY' || attempt === 10) throw error
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
      }
    }
  }
  tab = (name: string) => this.page.locator('.tab').filter({ has: this.page.getByText(name, { exact: true }) })
  dialog = () => this.page.locator('dialog.modal')

  async open(name: string) {
    await this.file(name).click()
    await expect(this.page.locator('.preview__name')).toHaveText(name)
  }

  /** FILE_SHOTS 폴더를 지정하면 화면을 저장한다. */
  async shot(name: string) {
    if (process.env.FILE_SHOTS) await this.page.screenshot({ path: join(process.env.FILE_SHOTS, `${name}.png`) })
  }
}
