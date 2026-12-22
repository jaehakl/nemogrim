import { evaluateRule, ruleContext } from '@shared/rules'
import type { Account } from '@shared/types'
import type { RemotePlaylist } from '../youtube/api'
import type { PlaylistEditor } from './editor'
import type { LibraryStore } from './store'

const PARALLEL = 3
const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

export class LibrarySync {
  readonly account: Account = { status: 'checking', syncing: false, error: null, syncedAt: null }
  private running: Promise<void> | null = null

  constructor(
    private readonly store: LibraryStore,
    private readonly editor: PlaylistEditor,
    private readonly notify: { library: () => void; account: () => void },
  ) {}

  update(change: Partial<Account>): void {
    Object.assign(this.account, change)
    this.notify.account()
  }

  /** 이미 동기화 중이면 그 결과를 함께 기다린다. */
  sync(): Promise<void> {
    this.running ??= this.run().finally(() => {
      this.running = null
    })
    return this.running
  }

  private async run(): Promise<void> {
    if (this.account.status !== 'ready') return
    this.update({ syncing: true, error: null })
    const problems: string[] = []
    try {
      let waiting: RemotePlaylist[] = []
      await this.editor.readAround(() => this.editor.playlists(), (remote) => {
        this.store.savePlaylists(remote)
        waiting = [...remote]
      })
      this.notify.library()
      await Promise.all(Array.from({ length: PARALLEL }, async () => {
        for (let next = waiting.shift(); next; next = waiting.shift()) {
          try {
            await this.refresh(next.id)
          } catch (error) {
            problems.push(`${next.title}: ${message(error)}`)
          }
        }
      }))
      if (!problems.length) {
        for (const smart of this.store.smartPlaylists()) {
          if (smart.linkedId) await this.pushSmart(smart.id).catch((error: unknown) => problems.push(`${smart.title}: ${message(error)}`))
        }
      }
    } catch (error) {
      problems.push(message(error))
    }
    this.update({
      syncing: false, syncedAt: problems.length ? this.account.syncedAt : Date.now(),
      error: problems.length ? problems.slice(0, 3).join('\n') : null,
    })
  }

  async refresh(id: string): Promise<void> {
    await this.editor.readAround(() => this.editor.read(id), (content) => this.store.saveContent(id, content))
    this.notify.library()
  }

  /** 자동 목록을 연결된 계정 목록에 반영한다. 결과가 비면 실수로 목록을 비우지 않도록 멈춘다. */
  async pushSmart(id: number): Promise<number> {
    const smart = this.store.smart(id)
    if (!smart.linkedId) throw new Error('연결된 계정 목록이 없습니다')
    const { tracks, playlists } = this.store.library()
    // 결과를 담는 목록 자신을 조건으로 쓰면 결과가 스스로를 바꾸게 된다.
    const context = ruleContext(playlists.filter((playlist) => playlist.id !== smart.linkedId))
    const result = evaluateRule(tracks, smart.rule, context).map((track) => track.id)
    if (!result.length) throw new Error('조건에 맞는 곡이 없어 계정 목록을 그대로 두었습니다')
    await this.editor.mirror(smart.linkedId, result, `"${smart.title}" 자동 목록 반영`)
    return result.length
  }
}
