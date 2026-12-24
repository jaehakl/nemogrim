import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { barAt, clamp, newId, PPQ, type Note } from '@shared/song'
import { engine, player } from '../audio/player'
import { Menu, type MenuEntry } from '../components/Menu'
import {
  activeTrack, changeSelected, commitNotes, copySelected, duplicateSelected, editor, endOf, pasteAt, selectNotes, splitSelected,
} from '../state/editor'
import { trackColor, view } from '../state/view'
import { ChangeDialog, type ChangeTarget } from './ChangeDialog'
import {
  draw, FLAGS, hitNote, KEYS, pitchAt, RULER, tickAt, TOP, VELOCITY, xOf, yOf, type Flag, type Geometry, type Scene, type Zone,
} from './rollView'

const EXTRA = PPQ * 4 * 8
const SHORTEST = PPQ * 4 * 40
const MIN_NOTE = 10

type Drag =
  | { kind: 'move'; note: Note; tick: number; pitch: number; copy: boolean; moved: boolean; base: Note[] }
  | { kind: 'stretch'; note: Note; zone: Zone; base: Note[]; created: boolean }
  | { kind: 'marquee'; x: number; y: number; scrollX: number; scrollY: number; keep: ReadonlySet<string> }
  | { kind: 'velocity'; x: number; base: Note[] }
  | { kind: 'loop'; tick: number; moved: boolean }

/** 새로 넣는 음표의 길이. 마지막으로 만들거나 고친 길이를 따라간다. */
let lastLength = PPQ
let lastVelocity = 90

export function PianoRoll() {
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const spacer = useRef<HTMLDivElement>(null)
  const live = useRef({
    drag: null as Drag | null, notes: null as Note[] | null, marquee: null as Scene['marquee'], hoverPitch: null as number | null,
    flags: [] as Flag[], playhead: 0, follow: true,
  })
  const redraw = useRef(() => {})
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuEntry[] } | null>(null)
  const [change, setChange] = useState<ChangeTarget | null>(null)

  const geometry = (): Geometry => {
    const { zoomX, zoomY } = view.get()
    const area = scroller.current!
    return { width: KEYS + area.clientWidth, height: TOP + area.offsetHeight + VELOCITY, scrollX: area.scrollLeft, scrollY: area.scrollTop, zoomX, zoomY }
  }

  useEffect(() => {
    const context = canvas.current!.getContext('2d')!
    const area = scroller.current!
    let frame = 0
    let shownTrack: string | null = null

    const paint = () => {
      frame = 0
      const state = editor.get()
      const { song } = state
      if (!song) return
      const { zoomX, zoomY, grid, ghosts } = view.get()
      const track = activeTrack(state)
      spacer.current!.style.width = `${Math.max(SHORTEST, endOf(song) + EXTRA) * zoomX}px`
      spacer.current!.style.height = `${128 * zoomY}px`

      // 트랙을 열면 음표가 있는 높이를 보여 준다.
      if (track && track.id !== shownTrack) {
        shownTrack = track.id
        const near = track.notes.length ? track.notes.reduce((sum, note) => sum + note.pitch, 0) / track.notes.length : track.drums ? 43 : 64
        area.scrollTop = (127 - near) * zoomY - area.clientHeight / 2
      }
      const { reveal } = view.get()
      if (reveal) {
        area.scrollTo({ left: Math.max(0, reveal.tick * zoomX - area.clientWidth / 3), top: (127 - reveal.pitch) * zoomY - area.clientHeight / 2 })
        queueMicrotask(() => view.set({ reveal: null }))
      }

      const { playing, loop, looping } = player.get()
      const playhead = engine.tick()
      if (playing && view.get().follow && live.current.follow && !live.current.drag) {
        const x = playhead * zoomX - area.scrollLeft
        if (x > area.clientWidth * 0.92 || x < 0) area.scrollLeft = Math.max(0, playhead * zoomX - area.clientWidth * 0.08)
      }
      const g = geometry()
      const ratio = window.devicePixelRatio
      const element = canvas.current!
      if (element.width !== Math.round(g.width * ratio) || element.height !== Math.round(g.height * ratio)) {
        element.width = Math.round(g.width * ratio)
        element.height = Math.round(g.height * ratio)
        element.style.width = `${g.width}px`
        element.style.height = `${g.height}px`
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      live.current.flags = draw(context, g, {
        song, track, notes: live.current.notes ?? track?.notes ?? [], selected: state.selected,
        color: trackColor(song.tracks.findIndex((item) => item.id === track?.id)),
        ghosts: ghosts ? song.tracks.flatMap((item, index) => (item.id === track?.id || item.drums !== track?.drums ? [] : [{ notes: item.notes, color: trackColor(index) }])) : [],
        grid, playhead, loop, looping, marquee: live.current.marquee, hoverPitch: live.current.hoverPitch,
      })
      if (playing) request()
    }
    const request = () => {
      frame ||= requestAnimationFrame(paint)
    }
    redraw.current = request

    const stops = [editor.subscribe(request), view.subscribe(request), player.subscribe(() => {
      live.current.follow = true
      request()
    })]
    const observer = new ResizeObserver(request)
    observer.observe(box.current!)
    area.addEventListener('scroll', request)

    const onWheel = (event: WheelEvent) => {
      const zoom = event.ctrlKey || event.altKey
      if (!zoom && !event.shiftKey) {
        // 건반이나 눈금 위에서 굴려도 함께 움직인다.
        if (!(event.target instanceof Node && area.contains(event.target))) area.scrollBy(event.deltaX, event.deltaY)
        live.current.follow = false
        return
      }
      event.preventDefault()
      const rect = box.current!.getBoundingClientRect()
      const g = geometry()
      const factor = Math.exp(-(event.deltaY || event.deltaX) * 0.0015)
      if (event.altKey) {
        const y = event.clientY - rect.top
        const pitch = (y - TOP + g.scrollY) / g.zoomY
        const zoomY = clamp(g.zoomY * factor, 5, 32)
        view.set({ zoomY })
        spacer.current!.style.height = `${128 * zoomY}px`
        area.scrollTop = pitch * zoomY - (y - TOP)
      } else if (event.ctrlKey) {
        const x = event.clientX - rect.left
        const tick = tickAt(g, x)
        const zoomX = clamp(g.zoomX * factor, 0.004, 1.2)
        view.set({ zoomX })
        spacer.current!.style.width = `${Math.max(SHORTEST, endOf(editor.get().song) + EXTRA) * zoomX}px`
        area.scrollLeft = tick * zoomX - (x - KEYS)
      } else {
        area.scrollLeft += event.deltaY || event.deltaX
        live.current.follow = false
      }
    }
    const element = box.current!
    element.addEventListener('wheel', onWheel, { passive: false })
    request()
    return () => {
      cancelAnimationFrame(frame)
      stops.forEach((stop) => stop())
      observer.disconnect()
      area.removeEventListener('scroll', request)
      element.removeEventListener('wheel', onWheel)
    }
  }, [])

  const place = (event: { clientX: number; clientY: number }) => {
    const rect = box.current!.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }
  const snapper = (event: { altKey: boolean }) => {
    const { grid, snap } = view.get()
    return snap && !event.altKey ? grid : 0
  }
  const nearest = (tick: number, grid: number) => (grid ? Math.round(tick / grid) * grid : Math.round(tick))

  function show(notes: Note[] | null) {
    live.current.notes = notes
    redraw.current()
  }

  function down(event: ReactPointerEvent) {
    const area = scroller.current!
    const track = activeTrack(editor.get())
    if (!track || event.button !== 0) return
    const { x, y } = place(event)
    const g = geometry()
    // 스크롤 막대를 누른 것은 건드리지 않는다.
    if (x > g.width || y > TOP + area.clientHeight) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const { selected } = editor.get()
    const hit = hitNote(g, track.notes, x, y)
    if (hit) {
      const { note, zone } = hit
      if (event.shiftKey) {
        const next = new Set(selected)
        if (!next.delete(note.id)) next.add(note.id)
        selectNotes(next)
        return
      }
      if (!selected.has(note.id)) selectNotes([note.id])
      lastLength = note.duration
      lastVelocity = note.velocity
      void engine.audition(track, note.pitch, note.velocity)
      live.current.drag = zone !== 'body' && !event.ctrlKey
        ? { kind: 'stretch', note, zone, base: track.notes, created: false }
        : { kind: 'move', note, tick: tickAt(g, x), pitch: note.pitch, copy: event.ctrlKey, moved: false, base: track.notes }
      return
    }
    if (view.get().tool === 'draw' && !event.shiftKey && !event.ctrlKey) {
      create(event, tickAt(g, x), pitchAt(g, y))
      return
    }
    live.current.drag = { kind: 'marquee', x, y, scrollX: g.scrollX, scrollY: g.scrollY, keep: event.shiftKey || event.ctrlKey ? selected : new Set() }
    if (!event.shiftKey && !event.ctrlKey) selectNotes([])
  }

  function create(event: { altKey: boolean }, tick: number, pitch: number) {
    const track = activeTrack(editor.get())!
    if (pitch < 0 || pitch > 127) return
    const grid = snapper(event)
    const note: Note = {
      id: newId(), tick: Math.max(0, grid ? Math.floor(tick / grid) * grid : Math.round(tick)),
      duration: track.drums ? Math.min(lastLength, PPQ / 4) : lastLength, pitch, velocity: lastVelocity,
    }
    const base = [...track.notes, note]
    live.current.drag = { kind: 'stretch', note, zone: 'end', base, created: true }
    selectNotes([note.id])
    show(base)
    void engine.audition(track, pitch, note.velocity)
  }

  function move(event: ReactPointerEvent) {
    const { drag } = live.current
    const track = activeTrack(editor.get())
    const g = geometry()
    const { x, y } = place(event)
    const pitch = pitchAt(g, y)
    if (!drag) {
      const hit = track && hitNote(g, track.notes, x, y)
      scroller.current!.style.cursor = !hit ? (view.get().tool === 'draw' ? 'crosshair' : 'default') : hit.zone === 'body' ? 'grab' : 'ew-resize'
      if (live.current.hoverPitch !== pitch) {
        live.current.hoverPitch = pitch
        redraw.current()
      }
      return
    }
    live.current.hoverPitch = pitch
    const grid = snapper(event)
    const { selected } = editor.get()
    if (drag.kind === 'move') {
      const chosen = drag.base.filter((note) => selected.has(note.id))
      if (!chosen.length) return
      const wanted = nearest(drag.note.tick + tickAt(g, x) - drag.tick, grid) - drag.note.tick
      const ticks = Math.max(wanted, -Math.min(...chosen.map((note) => note.tick)))
      const steps = clamp(pitch - drag.note.pitch, -Math.min(...chosen.map((note) => note.pitch)), 127 - Math.max(...chosen.map((note) => note.pitch)))
      if (!drag.moved && !ticks && !steps) return
      drag.moved = true
      if (track && drag.note.pitch + steps !== drag.pitch) {
        drag.pitch = drag.note.pitch + steps
        void engine.audition(track, drag.pitch, drag.note.velocity)
      }
      const shifted = (note: Note) => ({ ...note, tick: note.tick + ticks, pitch: note.pitch + steps })
      show(drag.copy
        ? [...drag.base, ...chosen.map((note) => ({ ...shifted(note), id: `copy-${note.id}` }))]
        : drag.base.map((note) => (selected.has(note.id) ? shifted(note) : note)))
    } else if (drag.kind === 'stretch') {
      const smallest = grid || MIN_NOTE
      const { note } = drag
      if (drag.zone === 'end') {
        const end = nearest(tickAt(g, x), grid)
        // 누르기만 하고 끌지 않았으면 마지막 길이를 그대로 쓴다.
        if (drag.created && Math.abs(xOf(g, note.tick) - x) < 12 && live.current.notes === drag.base) return
        const delta = Math.max(smallest, end - note.tick) - note.duration
        show(drag.base.map((item) => (selected.has(item.id) ? { ...item, duration: Math.max(Math.min(smallest, item.duration), item.duration + delta) } : item)))
      } else {
        const delta = nearest(tickAt(g, x), grid) - note.tick
        show(drag.base.map((item) => {
          if (!selected.has(item.id)) return item
          const tick = clamp(item.tick + delta, 0, item.tick + item.duration - Math.min(smallest, item.duration))
          return { ...item, tick, duration: item.tick + item.duration - tick }
        }))
      }
    } else if (drag.kind === 'marquee' && track) {
      const startX = drag.x + drag.scrollX - g.scrollX
      const startY = drag.y + drag.scrollY - g.scrollY
      const marquee = { left: Math.min(startX, x), right: Math.max(startX, x), top: Math.min(startY, y), bottom: Math.max(startY, y) }
      live.current.marquee = marquee
      const inside = track.notes.filter((note) => {
        const top = yOf(g, note.pitch)
        return xOf(g, note.tick) < marquee.right && xOf(g, note.tick + note.duration) > marquee.left && top < marquee.bottom && top + g.zoomY > marquee.top
      })
      selectNotes([...drag.keep, ...inside.map((note) => note.id)])
      redraw.current()
    }
  }

  function up() {
    const { drag, notes } = live.current
    live.current.drag = null
    live.current.marquee = null
    if (drag && (drag.kind === 'move' || drag.kind === 'stretch' || drag.kind === 'velocity') && notes) {
      if (drag.kind === 'move' && drag.copy) {
        const copies = notes.slice(drag.base.length).map((note) => ({ ...note, id: newId() }))
        commitNotes((current) => [...current, ...copies])
        selectNotes(copies.map((note) => note.id))
      } else {
        const changed = new Map(notes.map((note) => [note.id, note]))
        const created = drag.kind === 'stretch' && drag.created ? changed.get(drag.note.id) : undefined
        if (created) lastLength = created.duration
        else if (drag.kind === 'stretch') lastLength = changed.get(drag.note.id)?.duration ?? lastLength
        commitNotes((current) => [...current.map((note) => changed.get(note.id) ?? note), ...(created ? [created] : [])])
      }
    }
    show(null)
  }

  function paintVelocity(event: ReactPointerEvent) {
    const { drag } = live.current
    if (drag?.kind !== 'velocity') return
    const g = geometry()
    const { x, y } = place(event)
    const velocity = Math.round(clamp((g.height - 4 - y) / (VELOCITY - 14), 0.01, 1) * 127)
    const [left, right] = [Math.min(drag.x, x) - 5, Math.max(drag.x, x) + 5]
    const { selected } = editor.get()
    drag.x = x
    lastVelocity = velocity
    show((live.current.notes ?? drag.base).map((note) => {
      const at = xOf(g, note.tick)
      return at >= left && at <= right && (!selected.size || selected.has(note.id)) ? { ...note, velocity } : note
    }))
  }

  function openMenu(event: React.MouseEvent) {
    event.preventDefault()
    const track = activeTrack(editor.get())
    if (!track) return
    const { x, y } = place(event)
    const g = geometry()
    const hit = hitNote(g, track.notes, x, y)
    if (hit && !editor.get().selected.has(hit.note.id)) selectNotes([hit.note.id])
    const at = nearest(tickAt(g, x), snapper(event))
    const some = editor.get().selected.size > 0
    setMenu({
      x: event.clientX, y: event.clientY,
      items: [
        { label: '잘라내기', disabled: !some, run: () => { if (copySelected()) changeSelected(() => null) } },
        { label: '복사', disabled: !some, run: () => void copySelected() },
        { label: '여기에 붙여넣기', run: () => pasteAt(at) },
        { label: '이어서 복제', disabled: !some, run: () => duplicateSelected(view.get().grid) },
        'separator',
        { label: '여기에서 나누기', disabled: !some, run: () => splitSelected(at) },
        { label: '박자 맞추기…', run: () => view.set({ dialog: 'quantize' }) },
        { label: '모두 선택', run: () => selectNotes(track.notes.map((note) => note.id)) },
        'separator',
        { label: '삭제', danger: true, disabled: !some, run: () => changeSelected(() => null) },
      ],
    })
  }

  const barTick = (tick: number, round: boolean) => {
    const bar = barAt(editor.get().song!.meters, Math.max(0, tick))
    return round && tick - bar.tick > bar.length / 2 ? bar.tick + bar.length : bar.tick
  }

  const flagAt = (x: number) => live.current.flags.find((flag) => x >= flag.left && x <= flag.right)

  return (
    <div className="roll" ref={box}>
      <canvas ref={canvas} aria-hidden />
      <div
        className="roll__ruler" style={{ left: KEYS, height: RULER }} title="누르면 재생 위치를 옮기고, 끌면 반복 구간을 정합니다"
        onPointerDown={(event) => {
          if (event.button !== 0) return
          event.currentTarget.setPointerCapture(event.pointerId)
          live.current.drag = { kind: 'loop', tick: Math.max(0, tickAt(geometry(), place(event).x)), moved: false }
        }}
        onPointerMove={(event) => {
          const { drag } = live.current
          if (drag?.kind !== 'loop') return
          const tick = Math.max(0, tickAt(geometry(), place(event).x))
          if (!drag.moved && Math.abs(tick - drag.tick) * view.get().zoomX < 5) return
          drag.moved = true
          const grid = snapper(event) || 1
          const start = Math.floor(Math.min(tick, drag.tick) / grid) * grid
          player.set({ loop: { start, end: Math.max(start + PPQ / 4, Math.ceil(Math.max(tick, drag.tick) / grid) * grid) } })
        }}
        onPointerUp={(event) => {
          const { drag } = live.current
          live.current.drag = null
          if (drag?.kind !== 'loop') return
          if (drag.moved) engine.setLoop(player.get().loop, true)
          else engine.seek(nearest(tickAt(geometry(), place(event).x), snapper(event)))
          redraw.current()
        }}
        onDoubleClick={() => engine.setLoop(null)}
      />
      <div
        className="roll__flags" style={{ left: KEYS, top: RULER, height: FLAGS }} title="템포, 박자, 조. 눌러서 고치거나 빈 곳을 눌러 바꿉니다"
        onClick={(event) => {
          const { x } = place(event)
          const flag = flagAt(x)
          if (flag) {
            setChange({ kind: flag.kind, tick: flag.tick, existing: true })
            return
          }
          const tick = Math.max(0, tickAt(geometry(), x))
          setMenu({
            x: event.clientX, y: event.clientY,
            items: [
              { label: '여기부터 템포 바꾸기…', run: () => setChange({ kind: 'tempo', tick: nearest(tick, PPQ), existing: false }) },
              { label: '이 마디부터 박자 바꾸기…', run: () => setChange({ kind: 'meter', tick: barTick(tick, false), existing: false }) },
              { label: '이 마디부터 조 바꾸기…', run: () => setChange({ kind: 'key', tick: barTick(tick, false), existing: false }) },
            ],
          })
        }}
      />
      <div
        className="roll__keys" style={{ top: TOP, width: KEYS, bottom: VELOCITY }}
        onPointerDown={(event) => {
          const track = activeTrack(editor.get())
          if (!track || event.button !== 0) return
          event.currentTarget.setPointerCapture(event.pointerId)
          live.current.hoverPitch = pitchAt(geometry(), place(event).y)
          redraw.current()
          void engine.audition(track, live.current.hoverPitch, 95, 1.2)
        }}
        onPointerMove={(event) => {
          const track = activeTrack(editor.get())
          const pitch = clamp(pitchAt(geometry(), place(event).y), 0, 127)
          if (pitch === live.current.hoverPitch) return
          live.current.hoverPitch = pitch
          redraw.current()
          if (track && event.buttons & 1) void engine.audition(track, pitch, 95, 1.2)
        }}
        onDoubleClick={(event) => {
          const pitch = pitchAt(geometry(), place(event).y)
          selectNotes(activeTrack(editor.get())?.notes.filter((note) => note.pitch === pitch).map((note) => note.id) ?? [])
        }}
      />
      <div
        ref={scroller} className="roll__scroll" style={{ left: KEYS, top: TOP, bottom: VELOCITY }} role="application" aria-label="피아노 롤"
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { live.current.drag = null; live.current.marquee = null; show(null) }}
        onPointerLeave={() => { live.current.hoverPitch = null; redraw.current() }}
        onDoubleClick={(event) => {
          const { x, y } = place(event)
          const g = geometry()
          const track = activeTrack(editor.get())
          if (!track || view.get().tool !== 'select' || hitNote(g, track.notes, x, y)) return
          create(event, tickAt(g, x), pitchAt(g, y))
          up()
        }}
        onContextMenu={openMenu}
      >
        <div ref={spacer} />
      </div>
      <div
        className="roll__velocity" style={{ left: KEYS, height: VELOCITY }} title="세기. 끌어서 그립니다"
        onPointerDown={(event) => {
          const track = activeTrack(editor.get())
          if (!track || event.button !== 0) return
          event.currentTarget.setPointerCapture(event.pointerId)
          live.current.drag = { kind: 'velocity', x: place(event).x, base: track.notes }
          paintVelocity(event)
        }}
        onPointerMove={paintVelocity} onPointerUp={up}
      />
      {menu && <Menu {...menu} onClose={() => setMenu(null)} />}
      {change && <ChangeDialog target={change} onClose={() => setChange(null)} />}
    </div>
  )
}
