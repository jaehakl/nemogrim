import { setTimeout as wait } from 'node:timers/promises'

const ATTEMPTS = 4

/** 끊기면 조금 기다렸다가 다시 받는다. */
export async function download(url: string, signal: AbortSignal, timeoutMs = 120_000): Promise<Buffer> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) })
      if (!response.ok) throw new HttpError(response.status)
      return Buffer.from(await response.arrayBuffer())
    } catch (error) {
      signal.throwIfAborted()
      if (attempt === ATTEMPTS) {
        throw error instanceof HttpError ? error : new Error('서버와 연결이 끊어졌습니다. 인터넷 연결을 확인하고 다시 시도하세요.', { cause: error })
      }
      await wait(1000 * 2 ** attempt, undefined, { signal })
    }
  }
}

class HttpError extends Error {
  constructor(status: number) {
    super(status === 403 || status === 429 ? '서버가 요청을 잠시 막았습니다. 나중에 다시 시도하세요.' : `서버 응답 ${status}`)
  }
}
