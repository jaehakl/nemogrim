import type { QueueItem, Repeat, Track } from '@shared/types'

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

  private wrap = (track: Track): QueueItem => ({ key: this.nextKey++, track })

  private shuffled(keys: number[]): number[] {
    const result = [...keys]
    for (let index = result.length - 1; index > 0; index -= 1) {
      const other = Math.floor(this.random() * (index + 1))
      ;[result[index], result[other]] = [result[other], result[index]]
    }
    return result
  }

  /** 지금 곡을 맨 앞에 두고 나머지를 섞는다. */
  private rebuildOrder(): void {
    const keys = this.items.map((item) => item.key)
    if (!this.shuffle) this.order = keys
    else {
      const rest = this.shuffled(keys.filter((key) => key !== this.currentKey))
      this.order = this.currentKey === null ? rest : [this.currentKey, ...rest]
    }
  }

  replace(tracks: Track[], index: number): void {
    this.items = tracks.map(this.wrap)
    this.currentKey = this.items[index]?.key ?? this.items[0]?.key ?? null
    this.rebuildOrder()
  }

  add(tracks: Track[], place: 'next' | 'last'): void {
    const added = tracks.map(this.wrap)
    const keys = added.map((item) => item.key)
    const after = (list: number[]) => (place === 'last' || this.currentKey === null ? list.length : list.indexOf(this.currentKey) + 1)
    this.items.splice(after(this.items.map((item) => item.key)), 0, ...added)
    if (!this.shuffle) this.rebuildOrder()
    else if (place === 'next') this.order.splice(after(this.order), 0, ...keys)
    else {
      // 뒤에 넣은 곡도 아직 듣지 않은 곡들 사이에 섞는다.
      const played = this.currentKey === null ? 0 : this.order.indexOf(this.currentKey) + 1
      this.order = [...this.order.slice(0, played), ...this.shuffled([...this.order.slice(played), ...keys])]
    }
    this.currentKey ??= this.order[0] ?? null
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
