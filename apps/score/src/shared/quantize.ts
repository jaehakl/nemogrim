import { byTime, PPQ, type Note } from './song'

/** 눈금 간격. 3은 셋잇단음표 */
export const GRIDS = [
  { ticks: PPQ * 4, label: '1/1' }, { ticks: PPQ * 2, label: '1/2' }, { ticks: PPQ, label: '1/4' }, { ticks: PPQ / 2, label: '1/8' },
  { ticks: PPQ / 4, label: '1/16' }, { ticks: PPQ / 8, label: '1/32' }, { ticks: PPQ / 3, label: '1/8 셋잇단' },
  { ticks: PPQ / 6, label: '1/16 셋잇단' },
] as const

export interface QuantizeOptions {
  grid: number
  /** 0~1. 1이면 눈금에 딱 맞춘다. */
  strength: number
  ends: boolean
}

/** ids에 든 음표만 눈금 쪽으로 옮긴다. 같은 음이 겹치면 앞의 음을 줄이고, 완전히 포개지면 하나만 남긴다. */
export function quantize(notes: Note[], ids: ReadonlySet<string>, { grid, strength, ends }: QuantizeOptions): Note[] {
  const pull = (tick: number, target: number) => Math.round(tick + (target - tick) * strength)
  const snap = (tick: number) => Math.round(tick / grid) * grid
  const moved = notes.map((note) => {
    if (!ids.has(note.id)) return note
    const tick = pull(note.tick, snap(note.tick))
    if (!ends) return { ...note, tick }
    const start = snap(note.tick)
    const end = Math.max(snap(note.tick + note.duration), start + grid)
    return { ...note, tick, duration: Math.max(1, pull(note.tick + note.duration, end) - tick) }
  }).sort(byTime)

  const last = new Map<number, number>()
  const result: (Note | null)[] = [...moved]
  for (const [index, note] of moved.entries()) {
    const before = last.get(note.pitch)
    const previous = before === undefined ? null : result[before]
    if (previous && previous.tick + previous.duration > note.tick && (ids.has(note.id) || ids.has(previous.id))) {
      if (previous.tick === note.tick) {
        result[before!] = null
        result[index] = previous.duration > note.duration ? { ...note, duration: previous.duration } : note
      } else {
        result[before!] = { ...previous, duration: note.tick - previous.tick }
      }
    }
    last.set(note.pitch, index)
  }
  return result.filter((note) => note !== null)
}
