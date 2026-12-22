import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent, type ReactNode } from 'react'
import {
  FiChevronsLeft, FiChevronsRight, FiCopy, FiCornerUpLeft, FiCornerUpRight, FiExternalLink, FiPlus, FiScissors, FiShare, FiTrash2, FiX, FiZoomIn, FiZoomOut,
} from 'react-icons/fi'
import { formatDuration, formatTimestamp } from '@shared/format'
import {
  clamp, duplicateClips, locate, MIN_CLIP_MS, moveClips, nearestBoundary, rangeLength, splitAt, startOf, totalDuration, trimEdge, trimToPlayhead,
} from '@shared/timeline'
import type { Clip, ItemType, Video } from '@shared/types'
import { TimeField } from '../components/fields'
import { thumbUrl } from '../lib/api'
import { isTyping } from '../lib/keyboard'
import { useStore } from '../lib/store'
import { dialogs } from '../library/dialogs'
import { ITEM_MIME } from '../library/ItemList'
import { clipsOf, commitClips, editor, playheadOf, redo, selectClips, setPlayhead, undo } from '../state/editor'
import { attempt, toast } from '../state/feedback'
import { library } from '../state/library'
import { addToEdit, clipsFromItems, closeTimeline, createEditWith, engine, openTarget, player, useEngine } from '../state/player'

const PADDING = 24
const FRAME_WIDTH = 92
const FRAME_STEPS = [200, 500, 1000, 2000, 5000, 10_000, 30_000, 60_000, 120_000, 300_000, 600_000, 1_800_000]
const RULER_STEPS = [100, 200, 500, 1000, 2000, 5000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000, 1_800_000, 3_600_000]
const MAX_SCALE = 0.6

const stepFor = (steps: number[], minimumMs: number) => steps.find((step) => step >= minimumMs) ?? steps.at(-1)!

export function Timeline() {
  const editId = useStore(editor, (state) => state.editId)
  const edits = useStore(library, (state) => state.edits)
  if (editId === null) {
    return (
      <div className="empty empty--row">
        <p>편집할 영상을 고르거나 새로 만드세요.</p>
        <button type="button" className="btn btn--primary" onClick={() => attempt(startNew)}><FiPlus /> 새 편집 영상</button>
        {edits.length > 0 && <EditSelect value="" />}
      </div>
    )
  }
  return <TimelineEditor key={editId} editId={editId} />
}

async function startNew() {
  const id = await createEditWith([])
  openTarget({ type: 'edit', id }, { autoplay: false })
}

function EditSelect({ value }: { value: number | '' }) {
  const edits = useStore(library, (state) => state.edits)
  return (
    <select className="field field--select" aria-label="편집 영상 선택" value={value}
      onChange={(event) => openTarget({ type: 'edit', id: Number(event.target.value) }, { autoplay: false })}>
      {value === '' && <option value="" disabled>편집 영상 선택…</option>}
      {edits.map((edit) => <option key={edit.id} value={edit.id}>{edit.title}</option>)}
    </select>
  )
}

/** 미리보기를 편집 결과로 바꾸고 그 위치로 간다. */
function showResult(editId: number, timeMs: number) {
  const { target } = player.get()
  if (target?.type === 'edit' && target.id === editId) engine.seek(timeMs)
  else openTarget({ type: 'edit', id: editId }, { autoplay: false, startMs: timeMs })
}

type Drag =
  | { kind: 'trim'; edge: 'start' | 'end'; clip: Clip; draft: Clip }
  | { kind: 'move'; ids: ReadonlySet<string>; offset: number; index: number }
  | null

function TimelineEditor({ editId }: { editId: number }) {
  const clips = useStore(editor, (state) => clipsOf(state, editId))
  const selected = useStore(editor, (state) => state.selected)
  const canUndo = useStore(editor, (state) => Boolean(state.histories[editId]?.past.length))
  const canRedo = useStore(editor, (state) => Boolean(state.histories[editId]?.future.length))
  const videoById = useStore(library, (state) => state.videoById)
  const showing = useStore(player, (state) => state.target?.type === 'edit' && state.target.id === editId)
  const scroller = useRef<HTMLDivElement>(null)
  const [viewport, setViewport] = useState({ left: 0, width: 800 })
  const [zoom, setZoom] = useState<number | null>(null)
  const [drag, setDrag] = useState<Drag>(null)
  const [dropIndex, setDropIndex] = useState<number | null>(null)

  const total = totalDuration(clips)
  const fit = Math.min(MAX_SCALE, Math.max(0.0001, (viewport.width - PADDING * 2 - 60) / Math.max(total, 5000)))
  const scale = zoom ?? fit
  const shown = drag?.kind === 'trim' ? clips.map((clip) => (clip.id === drag.clip.id ? drag.draft : clip)) : clips
  // 시작 쪽을 다듬는 동안에는 뒤 클립을 제자리에 두어야 손잡이가 마우스를 따라간다.
  const starts = useMemo(() => clips.map((_, index) => startOf(clips, index)), [clips])
  const shownStarts = drag?.kind === 'trim' && drag.edge === 'end' ? shown.map((_, index) => startOf(shown, index)) : starts

  useLayoutEffect(() => {
    const element = scroller.current!
    const measure = () => setViewport({ left: element.scrollLeft, width: element.clientWidth })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  /** 마우스(또는 화면 가운데) 아래의 시각을 고정한 채 확대한다. */
  const anchor = useRef<{ timeMs: number; x: number } | null>(null)
  function zoomBy(factor: number, x = viewport.width / 2) {
    const element = scroller.current!
    anchor.current = { timeMs: (element.scrollLeft + x - PADDING) / scale, x }
    const next = clamp(scale * factor, Math.min(fit, 0.02), MAX_SCALE)
    setZoom(next <= fit * 1.001 ? null : next)
  }
  useLayoutEffect(() => {
    if (!anchor.current) return
    scroller.current!.scrollLeft = anchor.current.timeMs * scale + PADDING - anchor.current.x
    anchor.current = null
  }, [scale])

  const wheel = useRef(zoomBy)
  useEffect(() => {
    wheel.current = zoomBy
  })
  useEffect(() => {
    const element = scroller.current!
    // React의 wheel은 passive라서 기본 동작을 막으려면 직접 등록해야 한다.
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      if (event.ctrlKey) wheel.current(event.deltaY < 0 ? 1.25 : 0.8, event.clientX - element.getBoundingClientRect().left)
      else element.scrollLeft += event.deltaY || event.deltaX
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [])

  const timeAt = (clientX: number) => {
    const element = scroller.current!
    return (clientX - element.getBoundingClientRect().left + element.scrollLeft - PADDING) / scale
  }

  const playhead = () => (showing ? engine.getState().timeMs : Math.min(playheadOf(editId), total))

  function apply(next: Clip[] | null, timeMs: number, reason: string) {
    if (!next) return toast(reason)
    commitClips(next)
    showResult(editId, clamp(timeMs, 0, totalDuration(next)))
  }

  const actions = {
    split: () => apply(splitAt(clips, playhead()), playhead(), '재생헤드를 나눌 위치로 옮기세요'),
    trimStart: () => {
      const time = playhead()
      const location = locate(clips, time)
      apply(trimToPlayhead(clips, time, 'start'), location ? starts[location.index] : 0, '잘라낼 부분이 없습니다')
    },
    trimEnd: () => apply(trimToPlayhead(clips, playhead(), 'end'), playhead(), '잘라낼 부분이 없습니다'),
    remove: () => {
      if (!selected.size) return toast('지울 클립을 선택하세요')
      const first = clips.findIndex((clip) => selected.has(clip.id))
      commitClips(clips.filter((clip) => !selected.has(clip.id)))
      showResult(editId, starts[first] ?? 0)
      selectClips([])
    },
    duplicate: () => {
      if (selected.size) commitClips(duplicateClips(clips, selected))
      else toast('복제할 클립을 선택하세요')
    },
  }

  const keys = useRef(actions)
  useEffect(() => {
    keys.current = actions
  })
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isTyping(event.target) || document.querySelector('dialog[open]')) return
      const run = (action: () => void) => {
        event.preventDefault()
        action()
      }
      if (event.ctrlKey) {
        if (event.code === 'KeyZ') run(event.shiftKey ? redo : undo)
        else if (event.code === 'KeyY') run(redo)
        else if (event.code === 'KeyD') run(keys.current.duplicate)
        else if (event.code === 'KeyA') run(() => selectClips(clipsOf(editor.get(), editId).map((clip) => clip.id)))
      } else if (event.code === 'Delete') run(keys.current.remove)
      else if (!showing) return
      else if (event.code === 'KeyS') run(keys.current.split)
      else if (event.code === 'KeyQ') run(keys.current.trimStart)
      else if (event.code === 'KeyW') run(keys.current.trimEnd)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editId, showing])

  /** 포인터를 놓을 때까지 움직임을 따라간다. */
  function track(event: PointerEvent, onMove: (moved: globalThis.PointerEvent) => void, onEnd: (cancelled: boolean) => void) {
    const element = event.currentTarget as HTMLElement
    element.setPointerCapture(event.pointerId)
    let finished = false
    const finish = (cancelled: boolean) => {
      if (finished) return
      finished = true
      element.removeEventListener('pointermove', onMove)
      onEnd(cancelled)
    }
    element.addEventListener('pointermove', onMove)
    element.addEventListener('pointerup', () => finish(false), { once: true })
    element.addEventListener('lostpointercapture', () => finish(true), { once: true })
  }

  function startScrub(event: PointerEvent) {
    if (event.button !== 0) return
    const seek = (clientX: number) => showResult(editId, clamp(timeAt(clientX), 0, total))
    seek(event.clientX)
    track(event, (moved) => seek(moved.clientX), () => undefined)
  }

  function startTrim(event: PointerEvent, clip: Clip, video: Video, edge: 'start' | 'end') {
    if (event.button !== 0) return
    event.stopPropagation()
    selectClips([clip.id])
    const origin = event.clientX
    const base = edge === 'start' ? clip.inMs : clip.outMs
    const frame = 1000 / (video.fps ?? 30)
    let draft = clip
    track(event, (moved) => {
      draft = trimEdge(clip, edge, base + (moved.clientX - origin) / scale, video.durationMs ?? clip.outMs)
      setDrag({ kind: 'trim', edge, clip, draft })
      engine.preview(video, edge === 'start' ? draft.inMs : Math.max(draft.inMs, draft.outMs - frame))
    }, (cancelled) => {
      setDrag(null)
      const index = clips.indexOf(clip)
      const changed = !cancelled && (draft.inMs !== clip.inMs || draft.outMs !== clip.outMs)
      if (changed) commitClips(clips.map((item) => (item === clip ? draft : item)))
      showResult(editId, edge === 'start' ? starts[index] : starts[index] + rangeLength(changed ? draft : clip) - frame)
    })
  }

  function startMove(event: PointerEvent, clip: Clip) {
    if (event.button !== 0) return
    event.stopPropagation()
    const origin = event.clientX
    const time = timeAt(event.clientX)
    const additive = event.ctrlKey || event.metaKey
    const ids = selected.has(clip.id) ? selected : new Set([clip.id])
    let target: number | null = null
    track(event, (moved) => {
      if (target === null && Math.abs(moved.clientX - origin) < 5) return
      if (!selected.has(clip.id)) selectClips([clip.id])
      target = nearestBoundary(clips, timeAt(moved.clientX))
      setDrag({ kind: 'move', ids, offset: moved.clientX - origin, index: target })
    }, (cancelled) => {
      setDrag(null)
      if (cancelled) return
      if (target !== null) {
        const next = moveClips(clips, ids, target)
        if (next.some((item, index) => item !== clips[index])) commitClips(next)
        const first = next.findIndex((item) => ids.has(item.id))
        showResult(editId, startOf(next, first))
      } else {
        if (additive) selectClips(selected.has(clip.id) ? [...selected].filter((id) => id !== clip.id) : [...selected, clip.id])
        else selectClips([clip.id])
        showResult(editId, clamp(time, 0, total))
      }
    })
  }

  const dropHandlers = {
    onDragOver: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes(ITEM_MIME)) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
      setDropIndex(nearestBoundary(clips, timeAt(event.clientX)))
    },
    onDragLeave: (event: DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node)) setDropIndex(null)
    },
    onDrop: (event: DragEvent) => {
      const data = event.dataTransfer.getData(ITEM_MIME)
      if (!data) return
      event.preventDefault()
      const index = nearestBoundary(clips, timeAt(event.clientX))
      setDropIndex(null)
      const { type, ids } = JSON.parse(data) as { type: ItemType; ids: number[] }
      attempt(() => addToEdit(clipsFromItems(type, ids), index))
    },
  }

  const single = selected.size === 1 ? clips.find((clip) => selected.has(clip.id)) : undefined
  const markerIndex = drag?.kind === 'move' ? drag.index : dropIndex

  return (
    <div className="timeline">
      <div className="timeline__tools">
        <EditSelect value={editId} />
        <Tool label="실행 취소 (Ctrl+Z)" icon={<FiCornerUpLeft />} run={undo} disabled={!canUndo} />
        <Tool label="다시 실행 (Ctrl+Y)" icon={<FiCornerUpRight />} run={redo} disabled={!canRedo} />
        <i />
        <Tool label="재생헤드에서 나누기 (S)" icon={<FiScissors />} run={actions.split} disabled={!clips.length} />
        <Tool label="재생헤드 앞 잘라내기 (Q)" icon={<FiChevronsRight />} run={actions.trimStart} disabled={!clips.length} />
        <Tool label="재생헤드 뒤 잘라내기 (W)" icon={<FiChevronsLeft />} run={actions.trimEnd} disabled={!clips.length} />
        <Tool label="복제 (Ctrl+D)" icon={<FiCopy />} run={actions.duplicate} disabled={!selected.size} />
        <Tool label="삭제 (Delete)" icon={<FiTrash2 />} run={actions.remove} disabled={!selected.size} />
        <i />
        <Tool label="축소" icon={<FiZoomOut />} run={() => zoomBy(0.67)} />
        <Tool label="확대 (Ctrl+휠)" icon={<FiZoomIn />} run={() => zoomBy(1.5)} />
        <button type="button" className="btn btn--small" disabled={zoom === null} onClick={() => setZoom(null)}>전체 보기</button>
        <span className="controls__space" />
        {!showing && <button type="button" className="btn btn--small" onClick={() => showResult(editId, playhead())}>편집 결과 보기</button>}
        <span className="muted">클립 {clips.length}개 · {formatDuration(total)}</span>
        <button type="button" className="btn btn--primary btn--small" disabled={!clips.length} onClick={() => dialogs.set({ exportEditId: editId })}><FiShare /> 내보내기</button>
        <Tool label="타임라인 닫기" icon={<FiX />} run={closeTimeline} />
      </div>

      <div className="timeline__scroll" ref={scroller} {...dropHandlers} onScroll={(event) => setViewport({ left: event.currentTarget.scrollLeft, width: event.currentTarget.clientWidth })}>
        <div className="timeline__content" style={{ width: Math.max(viewport.width, total * scale + PADDING * 2 + (zoom === null ? 0 : 120)) }}>
          <Ruler scale={scale} viewport={viewport} onPointerDown={startScrub} />
          <div className="timeline__track" onPointerDown={(event) => {
            if (event.target !== event.currentTarget) return
            selectClips([])
            startScrub(event)
          }}>
            {!clips.length && <p className="timeline__hint">목록의 영상이나 즐겨찾기를 여기로 끌어다 놓거나, 원본을 보면서 <kbd>I</kbd> <kbd>O</kbd> <kbd>E</kbd>로 구간을 넣으세요.</p>}
            {shown.map((clip, index) => {
              const video = videoById.get(clip.videoId)
              if (!video) return null
              const moving = drag?.kind === 'move' && drag.ids.has(clip.id)
              const lead = drag?.kind === 'trim' && drag.edge === 'start' && clip.id === drag.clip.id ? clip.inMs - drag.clip.inMs : 0
              const left = PADDING + (shownStarts[index] + lead) * scale
              const width = rangeLength(clip) * scale
              if (!moving && (left > viewport.left + viewport.width + 200 || left + width < viewport.left - 200)) return null
              return (
                <div
                  key={clip.id} className={`clip${selected.has(clip.id) ? ' clip--selected' : ''}${moving ? ' clip--moving' : ''}${video.missing ? ' clip--missing' : ''}`}
                  style={{ left, width: Math.max(2, width), transform: moving ? `translateX(${drag.offset}px)` : undefined }}
                  title={`${video.title}\n${formatTimestamp(clip.inMs)} ~ ${formatTimestamp(clip.outMs)}`}
                  onPointerDown={(event) => startMove(event, clip)}
                  onDoubleClick={() => openTarget({ type: 'video', id: video.id }, { startMs: clip.inMs, autoplay: false })}
                >
                  <Filmstrip clip={clip} video={video} scale={scale} left={left} viewport={viewport} />
                  <span className="clip__label">{video.missing && '파일 없음 · '}{video.title}</span>
                  <span className="clip__length">{formatTimestamp(rangeLength(clip))}</span>
                  <span className="clip__handle clip__handle--start" onPointerDown={(event) => startTrim(event, clip, video, 'start')} />
                  <span className="clip__handle clip__handle--end" onPointerDown={(event) => startTrim(event, clip, video, 'end')} />
                </div>
              )
            })}
            {markerIndex !== null && <span className="timeline__drop" style={{ left: PADDING + startOf(clips, markerIndex) * scale }} />}
          </div>
          <Playhead editId={editId} showing={showing} total={total} scale={scale} scroller={scroller} hidden={drag?.kind === 'trim'} />
        </div>
      </div>

      <ClipInspector clip={single} video={single && videoById.get(single.videoId)} onChange={(next) => {
        commitClips(clips.map((clip) => (clip.id === next.id ? next : clip)))
        showResult(editId, starts[clips.findIndex((clip) => clip.id === next.id)])
      }} count={selected.size} />
    </div>
  )
}

function Tool({ label, icon, run, disabled }: { label: string; icon: ReactNode; run: () => void; disabled?: boolean }) {
  return <button type="button" className="icon-btn" title={label} aria-label={label} disabled={disabled} onClick={run}>{icon}</button>
}

function Ruler({ scale, viewport, onPointerDown }: { scale: number; viewport: { left: number; width: number }; onPointerDown: (event: PointerEvent) => void }) {
  const step = stepFor(RULER_STEPS, 90 / scale)
  const first = Math.max(0, Math.floor((viewport.left - PADDING) / scale / step))
  const count = Math.ceil(viewport.width / scale / step) + 2
  return (
    <div className="timeline__ruler" onPointerDown={onPointerDown}>
      {Array.from({ length: count }, (_, index) => (first + index) * step).map((time) => (
        <span key={time} style={{ left: PADDING + time * scale }}>{step < 1000 ? formatTimestamp(time) : formatDuration(time)}</span>
      ))}
    </div>
  )
}

/** 원본 시각의 배수 위치에 그림을 두어, 확대하거나 다듬어도 같은 그림을 다시 쓴다. */
function Filmstrip({ clip, video, scale, left, viewport }: { clip: Clip; video: Video; scale: number; left: number; viewport: { left: number; width: number } }) {
  if (video.kind === 'audio' || video.missing) return null
  const step = stepFor(FRAME_STEPS, FRAME_WIDTH / scale)
  const from = Math.max(clip.inMs, clip.inMs + (viewport.left - 100 - left) / scale)
  const to = Math.min(clip.outMs, clip.inMs + (viewport.left + viewport.width + 100 - left) / scale)
  const frames: number[] = []
  for (let time = Math.floor(from / step) * step; time < to; time += step) frames.push(time)
  return (
    <span className="clip__film">
      {frames.map((time) => (
        <img key={time} src={thumbUrl(video, time, 160)} alt="" draggable={false} style={{ left: (time - clip.inMs) * scale, width: step * scale }}
          onError={(event) => event.currentTarget.remove()} />
      ))}
    </span>
  )
}

function Playhead({ editId, showing, total, scale, scroller, hidden }: {
  editId: number
  showing: boolean
  total: number
  scale: number
  scroller: React.RefObject<HTMLDivElement | null>
  hidden: boolean
}) {
  const engineTime = useEngine((state) => state.timeMs)
  const playing = useEngine((state) => state.playing)
  const timeMs = Math.min(showing ? engineTime : playheadOf(editId), total)
  const x = PADDING + timeMs * scale
  useEffect(() => {
    const element = scroller.current
    if (!element || !showing || !playing) return
    if (x > element.scrollLeft + element.clientWidth - 40 || x < element.scrollLeft) element.scrollTo({ left: x - 80 })
  }, [x, showing, playing, scroller])
  useEffect(() => {
    if (playheadOf(editId) > total) setPlayhead(editId, total)
  }, [editId, total])
  return <span className={`timeline__playhead${showing ? '' : ' timeline__playhead--parked'}`} style={{ left: x }} hidden={hidden} />
}

function ClipInspector({ clip, video, count, onChange }: { clip?: Clip; video?: Video; count: number; onChange: (clip: Clip) => void }) {
  if (!clip || !video) {
    return <div className="inspector muted">{count > 1 ? `클립 ${count}개 선택` : '클립을 누르면 시작·끝 시각을 직접 고칠 수 있습니다. 양 끝을 끌면 길이가 바뀝니다.'}</div>
  }
  return (
    <div className="inspector">
      <strong title={video.title}>{video.title}</strong>
      <label>시작 <TimeField label="클립 시작" valueMs={clip.inMs} minMs={0} maxMs={clip.outMs - MIN_CLIP_MS} onCommit={(inMs) => onChange({ ...clip, inMs })} /></label>
      <label>끝 <TimeField label="클립 끝" valueMs={clip.outMs} minMs={clip.inMs + MIN_CLIP_MS} maxMs={video.durationMs ?? clip.outMs} onCommit={(outMs) => onChange({ ...clip, outMs })} /></label>
      <span className="muted">길이 {formatTimestamp(rangeLength(clip))}</span>
      <button type="button" className="btn btn--small" onClick={() => openTarget({ type: 'video', id: video.id }, { startMs: clip.inMs, autoplay: false })}><FiExternalLink /> 원본에서 보기</button>
    </div>
  )
}
