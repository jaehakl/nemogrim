import { spawn, type ChildProcess } from 'node:child_process'
import { join } from 'node:path'

export function binary(name: 'ffmpeg' | 'ffprobe'): string {
  const directory = process.env.NEMOGRIM_FFMPEG_DIR
  return directory ? join(directory, name) : name
}

export interface RunOptions {
  timeoutMs?: number
  signal?: AbortSignal
  onStdout?: (chunk: string) => void
}

export class CancelledError extends Error {
  constructor() {
    super('취소되었습니다')
  }
}

/** ffmpeg/ffprobe를 끝까지 실행하고 표준 출력을 돌려준다. */
export function run(name: 'ffmpeg' | 'ffprobe', args: string[], options: RunOptions = {}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) return reject(new CancelledError())
    const child = spawn(binary(name), args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const output: Buffer[] = []
    let errors = ''
    let timedOut = false
    const timer = options.timeoutMs
      ? setTimeout(() => { timedOut = true; child.kill('SIGKILL') }, options.timeoutMs)
      : undefined
    const abort = () => child.kill('SIGKILL')
    options.signal?.addEventListener('abort', abort, { once: true })
    const cleanup = () => {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', abort)
    }
    child.stdout.on('data', (chunk: Buffer) => {
      if (options.onStdout) options.onStdout(chunk.toString())
      else output.push(chunk)
    })
    child.stderr.on('data', (chunk: Buffer) => { errors = (errors + chunk.toString()).slice(-4000) })
    child.on('error', (error: NodeJS.ErrnoException) => {
      cleanup()
      reject(error.code === 'ENOENT' ? new Error(`${name} 실행 파일을 찾을 수 없습니다`) : error)
    })
    child.on('close', (code) => {
      cleanup()
      if (options.signal?.aborted) reject(new CancelledError())
      else if (timedOut) reject(new Error(`${name} 처리가 제한 시간을 초과했습니다`))
      else if (code !== 0) reject(new Error(errors.trim().slice(-800) || `${name} 오류 (코드 ${code})`))
      else resolve(Buffer.concat(output))
    })
  })
}

export function spawnFfmpeg(args: string[]): ChildProcess {
  return spawn(binary('ffmpeg'), args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
}

/** 동시에 실행하는 작업 수를 제한한다. 나중에 요청한 작업(현재 화면)을 먼저 처리할 수 있다. */
export function createLimiter(limit: number, order: 'fifo' | 'lifo' = 'fifo') {
  const waiting: (() => void)[] = []
  let active = 0
  const next = () => {
    if (active >= limit) return
    const start = order === 'lifo' ? waiting.pop() : waiting.shift()
    if (!start) return
    active += 1
    start()
  }
  return <T>(task: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      waiting.push(() => {
        task().then(resolve, reject).finally(() => {
          active -= 1
          next()
        })
      })
      next()
    })
}
