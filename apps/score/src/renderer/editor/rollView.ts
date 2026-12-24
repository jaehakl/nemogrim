import { drumName } from '@shared/gm'
import { keyName } from '@shared/key'
import { barAt, isBlackKey, pitchName, PPQ, type Note, type Song, type Track } from '@shared/song'

export const KEYS = 76
export const RULER = 24
export const FLAGS = 22
export const TOP = RULER + FLAGS
export const VELOCITY = 88
/** 음표 끝을 잡아 길이를 바꿀 수 있는 폭 */
const EDGE = 7
const FONT = '"Pretendard", "Noto Sans KR", "Segoe UI", sans-serif'

export interface Geometry {
  width: number
  height: number
  scrollX: number
  scrollY: number
  zoomX: number
  zoomY: number
}

export const xOf = (g: Geometry, tick: number) => KEYS + tick * g.zoomX - g.scrollX
export const yOf = (g: Geometry, pitch: number) => TOP + (127 - pitch) * g.zoomY - g.scrollY
export const tickAt = (g: Geometry, x: number) => (x - KEYS + g.scrollX) / g.zoomX
export const pitchAt = (g: Geometry, y: number) => 127 - Math.floor((y - TOP + g.scrollY) / g.zoomY)
export const laneTop = (g: Geometry) => g.height - VELOCITY

export type Zone = 'body' | 'start' | 'end'

export function hitNote(g: Geometry, notes: Note[], x: number, y: number): { note: Note; zone: Zone } | null {
  const pitch = pitchAt(g, y)
  for (let index = notes.length - 1; index >= 0; index -= 1) {
    const note = notes[index]
    if (note.pitch !== pitch) continue
    const left = xOf(g, note.tick)
    const right = Math.max(left + 4, xOf(g, note.tick + note.duration))
    if (x < left || x > right + 2) continue
    const edge = Math.min(EDGE, (right - left) / 3)
    return { note, zone: x > right - edge ? 'end' : x < left + edge ? 'start' : 'body' }
  }
  return null
}

export type FlagKind = 'tempo' | 'meter' | 'key'
export interface Flag { kind: FlagKind; tick: number; text: string; left: number; right: number }

/** 템포, 박자, 조 표시. 같은 곳에 있으면 옆으로 늘어놓는다. */
export function layoutFlags(context: CanvasRenderingContext2D, g: Geometry, song: Song): Flag[] {
  context.font = `600 11px ${FONT}`
  const items = [
    ...song.tempos.map(({ tick, bpm }) => ({ kind: 'tempo' as const, tick, text: `♩=${Math.round(bpm * 10) / 10}` })),
    ...song.meters.map(({ tick, beats, unit }) => ({ kind: 'meter' as const, tick, text: `${beats}/${unit}` })),
    ...song.keys.map((key) => ({ kind: 'key' as const, tick: key.tick, text: keyName(key) })),
  ].sort((a, b) => a.tick - b.tick)
  const flags: Flag[] = []
  for (const item of items) {
    const previous = flags.at(-1)
    const anchor = xOf(g, item.tick)
    const left = previous?.tick === item.tick ? previous.right + 4 : anchor + 2
    flags.push({ ...item, left, right: left + context.measureText(item.text).width + 12 })
  }
  // 촘촘한 템포 변화는 겹치지 않는 것만 보여 준다.
  let border = -Infinity
  return flags.filter((flag) => {
    if (flag.right < KEYS || flag.left > g.width || flag.left < border) return false
    border = flag.right + 2
    return true
  })
}

export interface Scene {
  song: Song
  track: Track | null
  /** 끌고 있는 동안의 음표 */
  notes: Note[]
  selected: ReadonlySet<string>
  color: string
  ghosts: { notes: Note[]; color: string }[]
  grid: number
  playhead: number
  loop: { start: number; end: number } | null
  looping: boolean
  marquee: { left: number; top: number; right: number; bottom: number } | null
  hoverPitch: number | null
}

const C = {
  white: '#171b23', black: '#13161d', line: '#1f2531', octave: '#2c3444', sub: '#1d222c', beat: '#282f3d', bar: '#465064',
  panel: '#12151b', border: '#252b38', text: '#a3abbb', faint: '#6f7889', accent: '#e5a00d', head: '#f4f6fb',
}

/** 화면에 보이는 음표 가운데 처음 것. 긴 음이 왼쪽에서 이어질 수 있어 그만큼 앞에서 시작한다. */
function visible(notes: Note[], from: number, to: number): Note[] {
  return notes.filter((note) => note.tick < to && note.tick + note.duration > from)
}

export function draw(context: CanvasRenderingContext2D, g: Geometry, scene: Scene): Flag[] {
  const { song, track, notes, selected, color } = scene
  const { width, height } = g
  const bottom = laneTop(g)
  const from = Math.max(0, tickAt(g, KEYS))
  const to = tickAt(g, width)
  context.clearRect(0, 0, width, height)
  context.fillStyle = C.panel
  context.fillRect(0, 0, width, height)

  // ── 바탕 ──
  context.save()
  context.beginPath()
  context.rect(KEYS, TOP, width - KEYS, bottom - TOP)
  context.clip()
  const highest = Math.min(127, pitchAt(g, TOP))
  const lowest = Math.max(0, pitchAt(g, bottom))
  for (let pitch = highest; pitch >= lowest; pitch -= 1) {
    const y = yOf(g, pitch)
    context.fillStyle = !track?.drums && isBlackKey(pitch) ? C.black : C.white
    context.fillRect(KEYS, y, width - KEYS, g.zoomY)
    context.fillStyle = pitch % 12 === 0 ? C.octave : C.line
    context.fillRect(KEYS, Math.round(y + g.zoomY) - 1, width - KEYS, 1)
  }
  context.restore()

  const bars: { x: number; index: number }[] = []
  const vertical = (tick: number, style: string) => {
    const x = Math.round(xOf(g, tick))
    if (x < KEYS) return
    context.fillStyle = style
    context.fillRect(x, TOP, 1, bottom - TOP)
    context.fillRect(x, bottom + 1, 1, VELOCITY - 1)
  }
  for (let bar = barAt(song.meters, from); bar.tick < to; bar = barAt(song.meters, bar.tick + bar.length)) {
    const beat = (PPQ * 4) / bar.meter.unit
    if (scene.grid * g.zoomX >= 7) for (let at = scene.grid; at < bar.length; at += scene.grid) vertical(bar.tick + at, C.sub)
    if (beat * g.zoomX >= 7) for (let at = beat; at < bar.length; at += beat) vertical(bar.tick + at, C.beat)
    vertical(bar.tick, C.bar)
    bars.push({ x: xOf(g, bar.tick), index: bar.index })
  }

  if (scene.loop) {
    const left = xOf(g, scene.loop.start)
    context.fillStyle = scene.looping ? 'rgba(229,160,13,0.07)' : 'rgba(163,171,187,0.05)'
    context.fillRect(Math.max(KEYS, left), TOP, xOf(g, scene.loop.end) - Math.max(KEYS, left), bottom - TOP)
  }

  // ── 음표 ──
  context.save()
  context.beginPath()
  context.rect(KEYS, TOP, width - KEYS, bottom - TOP)
  context.clip()
  for (const ghost of scene.ghosts) {
    context.fillStyle = ghost.color
    context.globalAlpha = 0.22
    for (const note of visible(ghost.notes, from, to)) {
      context.fillRect(xOf(g, note.tick), yOf(g, note.pitch) + 2, Math.max(2, note.duration * g.zoomX - 1), g.zoomY - 4)
    }
  }
  const shown = visible(notes, from, to)
  for (const note of shown) {
    const x = xOf(g, note.tick)
    const y = yOf(g, note.pitch)
    if (y > bottom || y + g.zoomY < TOP) continue
    const w = Math.max(3, note.duration * g.zoomX - 1)
    const h = Math.max(3, g.zoomY - 2)
    const chosen = selected.has(note.id)
    const playing = scene.playhead >= note.tick && scene.playhead < note.tick + note.duration
    context.globalAlpha = 0.45 + (note.velocity / 127) * 0.55
    context.fillStyle = color
    context.beginPath()
    context.roundRect(x, y + 1, w, h, Math.min(3, w / 2))
    context.fill()
    context.globalAlpha = 1
    if (chosen || playing) {
      context.fillStyle = chosen ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.18)'
      context.fill()
    }
    if (chosen) {
      context.strokeStyle = '#fff'
      context.lineWidth = 1.5
      context.stroke()
    }
    if (g.zoomY >= 12 && w > 26 && !track?.drums) {
      context.fillStyle = 'rgba(8,10,14,0.85)'
      context.font = `600 ${Math.min(11, g.zoomY - 3)}px ${FONT}`
      context.textBaseline = 'middle'
      context.fillText(pitchName(note.pitch), x + 4, y + g.zoomY / 2 + 0.5)
    }
  }
  context.globalAlpha = 1
  if (scene.marquee) {
    const { left, top, right, bottom: low } = scene.marquee
    context.fillStyle = 'rgba(90,169,255,0.12)'
    context.strokeStyle = '#5aa9ff'
    context.lineWidth = 1
    context.fillRect(left, top, right - left, low - top)
    context.strokeRect(left + 0.5, top + 0.5, right - left, low - top)
  }
  context.restore()

  // ── 세기 ──
  context.fillStyle = C.border
  context.fillRect(0, bottom, width, 1)
  context.save()
  context.beginPath()
  context.rect(KEYS, bottom, width - KEYS, VELOCITY)
  context.clip()
  const full = VELOCITY - 14
  for (const note of shown) {
    const x = xOf(g, note.tick)
    const size = (note.velocity / 127) * full
    context.fillStyle = selected.has(note.id) ? '#fff' : color
    context.fillRect(x, height - 4 - size, 2, size)
    context.beginPath()
    context.arc(x + 1, height - 4 - size, 3.5, 0, Math.PI * 2)
    context.fill()
  }
  context.restore()

  // ── 건반 ──
  context.save()
  context.beginPath()
  context.rect(0, TOP, KEYS, bottom - TOP)
  context.clip()
  context.textBaseline = 'middle'
  for (let pitch = highest; pitch >= lowest; pitch -= 1) {
    const y = yOf(g, pitch)
    const black = isBlackKey(pitch)
    if (track?.drums) {
      context.fillStyle = pitch === scene.hoverPitch ? '#2a3041' : C.panel
      context.fillRect(0, y, KEYS, g.zoomY)
      const name = drumName(pitch)
      if (name && g.zoomY >= 10) {
        context.fillStyle = C.text
        context.font = `500 10px ${FONT}`
        context.fillText(name, 5, y + g.zoomY / 2, KEYS - 8)
      }
    } else {
      context.fillStyle = pitch === scene.hoverPitch ? C.accent : black ? '#10131a' : '#d9dde6'
      context.fillRect(0, y, black ? KEYS * 0.62 : KEYS, g.zoomY)
      if (black) {
        context.fillStyle = '#d9dde6'
        context.fillRect(KEYS * 0.62, y, KEYS * 0.38, g.zoomY)
        context.fillStyle = 'rgba(0,0,0,0.25)'
        context.fillRect(KEYS * 0.62, y + g.zoomY / 2, KEYS * 0.38, 1)
      }
      if (pitch % 12 === 0 || pitch % 12 === 5) {
        context.fillStyle = 'rgba(0,0,0,0.25)'
        context.fillRect(0, Math.round(y + g.zoomY) - 1, KEYS, 1)
      }
      if (pitch % 12 === 0) {
        context.fillStyle = '#333a48'
        context.font = `600 10px ${FONT}`
        context.fillText(pitchName(pitch), KEYS - 24, y + g.zoomY / 2)
      }
    }
  }
  context.restore()
  context.fillStyle = C.panel
  context.fillRect(0, 0, KEYS, TOP)
  context.fillRect(0, bottom + 1, KEYS, VELOCITY)
  context.fillStyle = C.faint
  context.font = `500 11px ${FONT}`
  context.textBaseline = 'middle'
  context.fillText('세기', 12, bottom + VELOCITY / 2)
  context.fillRect(KEYS - 1, 0, 1, height)

  // ── 마디 눈금 ──
  context.save()
  context.beginPath()
  context.rect(KEYS, 0, width - KEYS, height)
  context.clip()
  context.fillStyle = C.panel
  context.fillRect(KEYS, 0, width - KEYS, TOP)
  if (scene.loop) {
    context.fillStyle = scene.looping ? 'rgba(229,160,13,0.55)' : 'rgba(163,171,187,0.3)'
    context.fillRect(xOf(g, scene.loop.start), 0, (scene.loop.end - scene.loop.start) * g.zoomX, 6)
  }
  context.font = `600 11px ${FONT}`
  let labelled = -Infinity
  for (const { x, index } of bars) {
    context.fillStyle = C.bar
    context.fillRect(Math.round(x), RULER - 8, 1, 8)
    if (x - labelled < 30) continue
    labelled = x
    context.fillStyle = C.text
    context.fillText(String(index + 1), x + 4, RULER / 2 + 3)
  }
  context.fillStyle = C.border
  context.fillRect(KEYS, RULER, width - KEYS, 1)
  context.fillRect(KEYS, TOP - 1, width - KEYS, 1)
  const flags = layoutFlags(context, g, song)
  const tones: Record<FlagKind, string> = { tempo: '#5aa9ff', meter: '#a3abbb', key: '#3ccf91' }
  for (const flag of flags) {
    context.fillStyle = '#1f2430'
    context.beginPath()
    context.roundRect(flag.left, RULER + 3, flag.right - flag.left, FLAGS - 6, 4)
    context.fill()
    context.fillStyle = tones[flag.kind]
    context.fillText(flag.text, flag.left + 6, RULER + FLAGS / 2 + 0.5)
  }

  // ── 재생 위치 ──
  const x = Math.round(xOf(g, scene.playhead))
  if (x >= KEYS - 1) {
    context.fillStyle = C.head
    context.fillRect(x, RULER - 6, 1, height)
    context.beginPath()
    context.moveTo(x - 5, RULER - 10)
    context.lineTo(x + 6, RULER - 10)
    context.lineTo(x + 0.5, RULER)
    context.fill()
  }
  context.restore()
  return flags
}
