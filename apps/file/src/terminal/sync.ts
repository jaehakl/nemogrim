import { samePath } from '../lib/paths'

/**
 * 목록과 터미널의 폴더를 맞춘다. 양쪽이 서로를 따라가므로, 내가 보낸 이동의 답과
 * 사용자가 친 `cd`를 구분하지 않으면 두 폴더 사이를 끝없이 오간다.
 */
export class FolderSync {
  /** 셸이 마지막으로 알린 폴더 */
  private at = ''
  /** 보내고 답을 기다리는 폴더. null이면 없다. */
  private asked: string | null
  /** 명령이 끝나면 옮길 폴더 */
  private waiting: string | null = null
  /** 켜지는 중에는 'starting', 명령을 실행하는 동안 'running' */
  phase: 'starting' | 'ready' | 'running' = 'starting'

  constructor(
    start: string,
    private readonly act: { go: (path: string) => void; navigate: (path: string) => void; changed: () => void },
  ) {
    this.asked = start
  }

  get pending(): string | null {
    return this.waiting
  }

  /** 목록이 이 폴더로 옮겼다. 내 PC에서는 마지막 폴더에 머문다. */
  follow(path: string): void {
    const current = this.asked || this.at
    this.waiting = null
    if (path && !samePath(path, current)) {
      if (this.phase === 'ready') {
        this.asked = path
        this.act.go(path)
      } else this.waiting = path
    }
    this.act.changed()
  }

  /** 셸이 지금 폴더를 알렸다. */
  report(path: string): void {
    this.at = path
    if (this.asked !== null) {
      // 내 PC에서 켠 터미널의 첫 위치는 목록에 반영하지 않는다.
      if (!this.asked || samePath(this.asked, path)) this.asked = null
      return
    }
    if (!this.waiting) this.act.navigate(path)
  }

  /** 입력을 기다린다. */
  ready(): void {
    this.phase = 'ready'
    const next = this.waiting
    this.waiting = null
    if (next && !samePath(next, this.at)) {
      this.asked = next
      this.act.go(next)
    }
    this.act.changed()
  }

  /** 사용자가 명령을 실행했다. */
  run(): void {
    this.phase = 'running'
    // 옮기지 못한 폴더를 계속 기다리지 않는다.
    this.asked = null
    this.act.changed()
  }
}
