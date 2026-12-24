import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { safeStorage } from 'electron'
// Node용은 빌드한 파일 안에서 require를 두 번 선언해 실행되지 않는다.
import { unzipSync } from 'fflate/browser'
import type { ModelSize, TranscribeOptions, TranscribePhase, TranscribeProgress, TranscriberState, TranscribeResult } from '@shared/types'
import { download } from '../download'
import { CancelledError, run } from '../media/ffmpeg'
import worker from './worker.py?raw'

const execute = promisify(execFile)

const PACKAGES = ['muscriptor==0.4.0', 'torch==2.11.0', 'torchaudio==2.11.0']
const PYTHON = '3.12'
const UV = {
  url: 'https://github.com/astral-sh/uv/releases/download/0.9.18/uv-x86_64-pc-windows-msvc.zip',
  sha256: '28cbe5d30907a774bfe27a517a39b494ec6f7d3816bda8bbf6f9645490449182',
}
/** 설치가 끝까지 됐다는 표시. 버전이 바뀌면 다시 설치하게 한다. */
const STAMP = JSON.stringify(PACKAGES)

type Message =
  | { type: 'probe'; gpu: string | null }
  | { type: 'progress'; phase: TranscribePhase; completed: number; total: number }
  | { type: 'done'; offset: number; beats: boolean }
  | { type: 'error'; code: 'auth' | 'memory' | 'empty' | 'failed'; message: string }

export class Transcriber {
  private state: TranscriberState = { status: 'missing', gpu: null, hasToken: false, message: null, error: null }
  private installing: AbortController | null = null
  private running: AbortController | null = null
  private readonly python: string
  private readonly tokenFile: string

  constructor(
    private readonly folder: string,
    dataFolder: string,
    private readonly notify: (state: TranscriberState) => void,
    private readonly progress: (progress: TranscribeProgress) => void,
    /** 테스트에서 실제 모델 대신 쓰는 명령 */
    private readonly fake = process.env.NEMOGRIM_SCORE_FAKE_WORKER,
  ) {
    this.python = join(folder, 'venv/Scripts/python.exe')
    this.tokenFile = join(dataFolder, 'huggingface.bin')
  }

  private update(patch: Partial<TranscriberState>): void {
    this.state = { ...this.state, ...patch }
    this.notify(this.state)
  }

  private hasToken(): boolean {
    const cache = process.env.HF_HOME ?? join(homedir(), '.cache/huggingface')
    return Boolean(process.env.HF_TOKEN) || existsSync(this.tokenFile) || existsSync(join(cache, 'token'))
  }

  async getState(): Promise<TranscriberState> {
    if (!this.installing) {
      const stamp = await readFile(join(this.folder, 'installed.json'), 'utf8').catch(() => null)
      const saved = stamp ? (JSON.parse(stamp) as { packages: string; gpu: string | null }) : null
      const ready = this.fake !== undefined || (saved?.packages === STAMP && existsSync(this.python))
      this.state = { ...this.state, status: ready ? 'ready' : 'missing', gpu: saved?.gpu ?? null }
    }
    this.state.hasToken = this.hasToken()
    return this.state
  }

  async setToken(token: string): Promise<void> {
    const value = token.trim()
    if (!/^hf_\w{10,}$/.test(value)) throw new Error('hf_로 시작하는 토큰을 넣으세요')
    if (!safeStorage.isEncryptionAvailable()) throw new Error('이 PC에서는 토큰을 암호화해 저장할 수 없습니다')
    await writeFile(this.tokenFile, safeStorage.encryptString(value))
    this.update({ hasToken: true })
  }

  private async environment(): Promise<NodeJS.ProcessEnv> {
    const stored = await readFile(this.tokenFile).then((data) => safeStorage.decryptString(data), () => null)
    const { VIRTUAL_ENV: _venv, PYTHONHOME: _home, PYTHONPATH: _path, ...env } = process.env
    return {
      ...env,
      PYTHONUTF8: '1', PYTHONNOUSERSITE: '1',
      TORCH_HOME: join(this.folder, 'torch'),
      HF_HUB_CACHE: join(this.folder, 'models'), HF_HUB_DISABLE_TELEMETRY: '1', HF_HUB_DISABLE_SYMLINKS_WARNING: '1',
      UV_CACHE_DIR: join(this.folder, 'cache'), UV_PYTHON_INSTALL_DIR: join(this.folder, 'python'),
      UV_PYTHON_PREFERENCE: 'only-managed', UV_NO_CONFIG: '1', UV_LINK_MODE: 'hardlink',
      ...(stored && { HF_TOKEN: stored }),
    }
  }

  private async findUv(signal: AbortSignal): Promise<string> {
    const local = join(this.folder, 'uv.exe')
    if (existsSync(local)) return local
    this.update({ message: '설치 도구(uv)를 받는 중' })
    const zip = await download(UV.url, signal, 300_000)
    if (createHash('sha256').update(zip).digest('hex') !== UV.sha256) throw new Error('받은 uv 파일이 올바르지 않습니다')
    const program = unzipSync(zip, { filter: (file) => file.name === 'uv.exe' })['uv.exe']
    if (!program) throw new Error('uv 압축 파일의 내용이 예상과 다릅니다')
    await writeFile(local, program)
    return local
  }

  /** 끝까지 실행한다. 중단하면 자식 프로세스까지 함께 끝낸다. */
  private execute(file: string, args: string[], env: NodeJS.ProcessEnv, signal: AbortSignal, onOutput: (line: string) => void): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(new CancelledError())
      const child = spawn(file, args, { cwd: this.folder, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      const recent: string[] = []
      const abort = () => endTree(child)
      signal.addEventListener('abort', abort, { once: true })
      createInterface({ input: child.stdout }).on('line', onOutput)
      createInterface({ input: child.stderr }).on('line', (line) => {
        recent.push(line)
        if (recent.length > 12) recent.shift()
        if (line.trim()) this.log(line)
      })
      child.on('error', (error) => {
        signal.removeEventListener('abort', abort)
        reject(error)
      })
      child.on('close', (code) => {
        signal.removeEventListener('abort', abort)
        if (signal.aborted) reject(new CancelledError())
        else if (code === 0) resolve()
        else reject(new Error(recent.join('\n').trim().slice(-700) || `코드 ${code}로 끝났습니다`))
      })
    })
  }

  private log(line: string): void {
    // eslint-disable-next-line no-control-regex
    if (this.installing) this.update({ message: line.replace(/\x1b\[[0-9;]*m/g, '').trim().slice(0, 160) })
  }

  async install(): Promise<void> {
    if (this.installing) return
    this.installing = new AbortController()
    const { signal } = this.installing
    this.update({ status: 'installing', message: '준비하는 중', error: null })
    try {
      await mkdir(this.folder, { recursive: true })
      await rm(join(this.folder, 'installed.json'), { force: true })
      const uv = await this.findUv(signal)
      const env = await this.environment()
      const hasGpu = await execute('nvidia-smi', ['-L'], { windowsHide: true }).then(({ stdout }) => stdout.includes('GPU'), () => false)
      await this.execute(uv, ['venv', '--clear', '--python', PYTHON, 'venv'], env, signal, () => {})
      this.update({ message: hasGpu ? 'PyTorch(CUDA)와 MuScriptor를 받는 중. 몇 GB라 오래 걸립니다.' : 'PyTorch와 MuScriptor를 받는 중' })
      await this.execute(uv, ['pip', 'install', '--python', this.python, `--torch-backend=${hasGpu ? 'cu128' : 'cpu'}`, ...PACKAGES], env, signal, () => {})
      await writeFile(join(this.folder, 'worker.py'), worker)
      this.update({ message: '박자를 찾는 모델을 받고 설치를 확인하는 중' })
      let gpu: string | null = null
      await this.work({ command: 'probe' }, signal, (message) => {
        if (message.type === 'probe') gpu = message.gpu
      })
      await writeFile(join(this.folder, 'installed.json'), JSON.stringify({ packages: STAMP, gpu }))
      await rm(join(this.folder, 'cache'), { recursive: true, force: true }).catch(() => {})
      this.update({ status: 'ready', gpu, message: null })
    } catch (error) {
      this.update({
        status: 'missing', message: null,
        error: error instanceof CancelledError || signal.aborted ? null : `채보 엔진을 설치하지 못했습니다.\n${(error as Error).message}`,
      })
    } finally {
      this.installing = null
    }
  }

  cancelInstall(): void {
    this.installing?.abort()
  }

  async remove(): Promise<void> {
    if (this.installing || this.running) throw new Error('작업 중에는 지울 수 없습니다')
    await rm(this.folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 })
    this.update({ status: 'missing', gpu: null, message: null, error: null })
  }

  private async work(request: object, signal: AbortSignal, onMessage: (message: Message) => void): Promise<void> {
    const [file, args] = this.fake ? [process.execPath, [this.fake]] : [this.python, ['-I', join(this.folder, 'worker.py')]]
    const env = { ...(await this.environment()), ...(this.fake && { ELECTRON_RUN_AS_NODE: '1' }) }
    await this.execute(file, [...args, JSON.stringify(request)], env, signal, (line) => {
      try {
        onMessage(JSON.parse(line) as Message)
      } catch {
        // 라이브러리가 직접 쓴 줄은 무시한다.
      }
    })
  }

  async transcribe(path: string, { model, instruments }: TranscribeOptions): Promise<TranscribeResult> {
    if (this.running) throw new Error('이미 다른 음원을 추출하고 있습니다')
    this.running = new AbortController()
    const { signal } = this.running
    await mkdir(this.folder, { recursive: true })
    const work = await mkdtemp(join(this.folder, 'job-'))
    try {
      this.progress({ phase: 'load', completed: 0, total: 0 })
      // 어떤 형식이든 읽을 수 있게 먼저 WAV로 바꾼다.
      const audio = join(work, 'audio.wav')
      await run('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-i', path, '-map', '0:a:0', '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le', audio], { signal })
      if (!this.fake) await writeFile(join(this.folder, 'worker.py'), worker)
      const output = join(work, 'result.mid')
      let done: Extract<Message, { type: 'done' }> | null = null as Extract<Message, { type: 'done' }> | null
      let failure: Extract<Message, { type: 'error' }> | null = null
      const finished = this.work({ command: 'transcribe', audio, output, model, instruments }, signal, (message) => {
        if (message.type === 'progress') this.progress({ phase: message.phase, completed: message.completed, total: message.total })
        else if (message.type === 'done') done = message
        else if (message.type === 'error') failure = message
      })
      await finished.catch((error: unknown) => {
        if (error instanceof CancelledError || !failure) throw error
      })
      if (failure) throw new Error(explain(failure, model))
      if (!done) throw new Error('채보 엔진이 결과를 내지 못하고 끝났습니다')
      return { midi: await readFile(output), name: basename(path, extname(path)), path, offset: done.offset, beats: done.beats }
    } finally {
      this.running = null
      await rm(work, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {})
    }
  }

  cancel(): void {
    this.running?.abort()
  }

  isBusy(): boolean {
    return Boolean(this.installing || this.running)
  }

  stop(): void {
    this.cancel()
    this.cancelInstall()
  }
}

/** Windows에서는 kill이 손자 프로세스를 남긴다. */
function endTree(child: ChildProcess): void {
  if (child.pid && process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' })
  else child.kill('SIGKILL')
}

export const modelPage = (model: ModelSize) => `https://huggingface.co/MuScriptor/muscriptor-${model}`

function explain({ code, message }: { code: string; message: string }, model: ModelSize): string {
  if (code === 'auth') {
    return `모델을 받을 수 없습니다. Hugging Face에서 muscriptor-${model}의 사용 조건에 동의했는지, 토큰이 맞는지 확인하세요.`
  }
  if (code === 'memory') return 'GPU 메모리가 부족합니다. 더 작은 모델을 고르거나 GPU를 쓰는 다른 프로그램을 닫으세요.'
  return code === 'empty' ? message : `추출하지 못했습니다.\n${message.slice(0, 500)}`
}
