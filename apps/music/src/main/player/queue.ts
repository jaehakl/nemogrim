import type { QueueItem, Repeat, Track } from '@shared/types'

export type Mark = Pick<QueueItem, 'suggested' | 'auto'>
const OWN: Mark = { suggested: false, auto: false }
/** 오래 이어 들어도 대기열이 끝없이 길어지지 않게, 이미 지나간 자동 추천곡은 이만큼만 남긴다. */
const MAX_PLAYED_AUTO = 100

/** 재생 대기열. 보이는 순서(items)와 셔플 때의 재생 순서(order)를 따로 둔다. */
export class Queue {
  items: QueueItem[] = []
  currentKey: number | null = null
  repeat: Repeat = 'off'
  shuffle = false
  private order: number[] = []
  private nextKey = 1

  constructor(private readonly random: () => number = Math.random) {}

  get current(): QueueItem | null {
    return this.items.find((item) => item.key === this.currentKey) ?? null
  }

  /** 지금 곡 뒤에 남은 곡 수 */
  get remaining(): number {
    return this.currentKey === null ? 0 : this.order.length - this.order.indexOf(this.currentKey) - 1
  }

  /** 재생 순서의 마지막 곡 */
  get last(): QueueItem | null {
    return this.items.find((item) => item.key === this.order.at(-1)) ?? null
  }

  private wrap = (track: Track, mark: Mark = OWN): QueueItem => ({ key: this.nextKey++, track, suggested: mark.suggested, auto: mark.auto })

  private shuffled(keys: number[]): number[] {
    const result = [...keys]
    for (let index = result.length - 1; index > 0; index -= 1) {
      const other = Math.floor(this.random() * (index + 1))
      ;[result[index], result[other]] = [result[other], result[index]]
    }
    return result
  }

  private autoKeys = () => new Set(this.items.filter((item) => item.auto).map((item) => item.key))

  /** 지금 곡을 맨 앞에 두고 나머지를 섞는다. 자동 추천곡은 섞지 않고 뒤에 둔다. */
  private rebuildOrder(): void {
    const keys = this.items.map((item) => item.key)
    const auto = this.autoKeys()
    if (!this.shuffle) this.order = keys
    // 자동 추천곡을 듣는 중이면 섞을 곡은 이미 모두 지나갔다.
    else if (this.currentKey === null || !auto.has(this.currentKey)) {
      const rest = keys.filter((key) => key !== this.currentKey)
      const own = this.shuffled(rest.filter((key) => !auto.has(key)))
      this.order = [...(this.currentKey === null ? [] : [this.currentKey]), ...own, ...rest.filter((key) => auto.has(key))]
    }
  }

  replace(tracks: Track[], index: number, marks: Mark[] = []): void {
    this.items = tracks.map((track, at) => this.wrap(track, marks[at]))
    this.currentKey = this.items[index]?.key ?? this.items[0]?.key ?? null
    this.rebuildOrder()
  }

  add(tracks: Track[], place: 'next' | 'last'): void {
    const added = tracks.map((track) => this.wrap(track))
    const keys = added.map((item) => item.key)
    const auto = this.autoKeys()
    // 직접 넣은 곡은 아직 듣지 않은 자동 추천곡보다 먼저 나온다.
    const after = (list: number[]) => {
      const current = this.currentKey === null ? 0 : list.indexOf(this.currentKey) + 1
      if (place === 'next' && this.currentKey !== null) return current
      return Math.max(current, list.findLastIndex((key) => !auto.has(key)) + 1)
    }
    this.items.splice(after(this.items.map((item) => item.key)), 0, ...added)
    if (!this.shuffle) this.rebuildOrder()
    else if (place === 'next') this.order.splice(after(this.order), 0, ...keys)
    else {
      // 뒤에 넣은 곡도 아직 듣지 않은 곡들 사이에 섞는다.
      const played = this.currentKey === null ? 0 : this.order.indexOf(this.currentKey) + 1
      const end = Math.max(played, after(this.order))
      this.order = [...this.order.slice(0, played), ...this.shuffled([...this.order.slice(played, end), ...keys]), ...this.order.slice(end)]
    }
    this.currentKey ??= this.order[0] ?? null
  }

  /** 추천곡을 맨 뒤에 순서대로 붙인다. */
  append(tracks: Track[]): void {
    const added = tracks.map((track) => this.wrap(track, { suggested: true, auto: true }))
    this.items.push(...added)
    this.order.push(...added.map((item) => item.key))
    const auto = this.autoKeys()
    const played = this.order.slice(0, Math.max(0, this.order.indexOf(this.currentKey ?? -1))).filter((key) => auto.has(key))
    this.remove(played.slice(0, -MAX_PLAYED_AUTO))
  }

  /** 아직 듣지 않은 자동 추천곡을 뺀다. */
  dropAuto(): void {
    const auto = this.autoKeys()
    this.remove(this.order.slice(this.order.length - this.remaining).filter((key) => auto.has(key)))
  }

  /** 지금 곡을 지우면 다음 곡이 현재 곡이 되고 true를 돌려준다. */
  remove(keys: number[]): boolean {
    const gone = new Set(keys)
    const lost = this.currentKey !== null && gone.has(this.currentKey)
    if (lost) {
      const index = this.order.indexOf(this.currentKey!)
      this.currentKey = this.order.slice(index).find((key) => !gone.has(key)) ?? null
    }
    this.items = this.items.filter((item) => !gone.has(item.key))
    this.order = this.order.filter((key) => !gone.has(key))
    return lost
  }

  move(keys: number[], before: number | null): void {
    const picked = new Set(keys)
    const moved = this.items.filter((item) => picked.has(item.key))
    let anchor = before === null ? this.items.length : this.items.findIndex((item) => item.key === before)
    while (anchor < this.items.length && picked.has(this.items[anchor].key)) anchor += 1
    const target = this.items[anchor]
    const rest = this.items.filter((item) => !picked.has(item.key))
    rest.splice(target ? rest.indexOf(target) : rest.length, 0, ...moved)
    this.items = rest
    if (!this.shuffle) this.rebuildOrder()
  }

  setShuffle(on: boolean): void {
    this.shuffle = on
    this.rebuildOrder()
  }

  select(key: number): boolean {
    if (!this.items.some((item) => item.key === key)) return false
    this.currentKey = key
    return true
  }

  /** 다음 곡으로 옮긴다. 더 없으면 false. automatic은 곡이 끝나서 넘어가는 경우다. */
  next(automatic: boolean): boolean {
    if (this.currentKey === null) return false
    if (automatic && this.repeat === 'one') return true
    const index = this.order.indexOf(this.currentKey)
    if (index + 1 < this.order.length) {
      this.currentKey = this.order[index + 1]
      return true
    }
    if (this.repeat === 'off') return false
    if (this.shuffle && this.order.length > 1) {
      const last = this.currentKey
      this.order = this.shuffled(this.order)
      if (this.order[0] === last) this.order.push(this.order.shift()!)
    }
    this.currentKey = this.order[0]
    return true
  }

  previous(): boolean {
    if (this.currentKey === null) return false
    const index = this.order.indexOf(this.currentKey)
    if (index > 0) this.currentKey = this.order[index - 1]
    else if (this.repeat === 'all') this.currentKey = this.order.at(-1)!
    return true
  }
}
