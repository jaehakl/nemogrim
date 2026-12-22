import { useMemo, useRef, useState, type PointerEvent } from 'react'
import { formatDuration, formatTimestamp } from '@shared/format'
import { clamp, locate, startOf } from '@shared/timeline'
import { thumbUrl } from '../lib/api'
import { useStore } from '../lib/store'
import { editor } from '../state/editor'
import { library } from '../state/library'
import { engine, player, segmentsOf, useEngine } from '../state/player'

/** 미리보기 그림을 재사용하도록 시각을 묶는 간격. 짧은 영상은 촘촘하게 한다. */
const previewStep = (durationMs: number) => Math.max(500, Math.ceil(durationMs / 200 / 500) * 500)

export function SeekBar() {
  const timeMs = useEngine((state) => state.timeMs)
  const durationMs = useEngine((state) => state.durationMs)
  const target = useStore(player, (state) => state.target)
  const marks = useStore(player, (state) => state.marks)
  const histories = useStore(editor, (state) => state.histories)
  const favorites = useStore(library, (state) => state.favorites)
  const videoById = useStore(library, (state) => state.videoById)
  const bar = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)
  const [hover, setHover] = useState<{ x: number; timeMs: number } | null>(null)
  const [failedUrl, setFailedUrl] = useState('')

  // segmentsOf는 저장소를 직접 읽으므로 바뀔 수 있는 값을 의존성에 적는다.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const segments = useMemo(() => segmentsOf(target), [target, histories, videoById, favorites])
  const sections = target?.type === 'video' ? favorites.filter((favorite) => favorite.videoId === target.id) : []
  const percent = (value: number) => `${durationMs ? clamp((value / durationMs) * 100, 0, 100) : 0}%`

  function timeAt(event: PointerEvent) {
    const box = bar.current!.getBoundingClientRect()
    const x = clamp(event.clientX - box.left, 0, box.width)
    return { x, timeMs: (x / box.width) * durationMs }
  }

  const location = hover && locate(segments, hover.timeMs)
  const hovered = location && segments[location.index]
  const step = previewStep(durationMs)
  const preview = hovered && hovered.video.kind === 'video'
    ? thumbUrl(hovered.video, clamp(Math.round(location.sourceMs / step) * step, hovered.inMs, hovered.outMs), 160) : null

  return (
    <div
      ref={bar} className="seekbar" role="slider" aria-label="재생 위치" tabIndex={-1}
      aria-valuemin={0} aria-valuemax={Math.round(durationMs / 1000)} aria-valuenow={Math.round(timeMs / 1000)} aria-valuetext={formatDuration(timeMs)}
      onPointerDown={(event) => {
        if (event.button !== 0 || !durationMs) return
        event.currentTarget.setPointerCapture(event.pointerId)
        dragging.current = true
        engine.seek(timeAt(event).timeMs)
      }}
      onPointerMove={(event) => {
        if (!durationMs) return
        const position = timeAt(event)
        setHover(position)
        if (dragging.current) engine.seek(position.timeMs)
      }}
      onLostPointerCapture={() => {
        dragging.current = false
      }}
      onPointerLeave={() => setHover(null)}
    >
      <div className="seekbar__track">
        <div className="seekbar__fill" style={{ width: percent(timeMs) }} />
        {segments.length > 1 && segments.slice(1).map((segment, index) => (
          <span key={segment.id} className="seekbar__cut" style={{ left: percent(startOf(segments, index + 1)) }} />
        ))}
        {sections.map((favorite) => (
          <span key={favorite.id} className="seekbar__favorite" style={{ left: percent(favorite.startMs), width: percent(favorite.endMs - favorite.startMs) }} />
        ))}
        {(marks.inMs !== null || marks.outMs !== null) && (
          <span className="seekbar__range" style={{ left: percent(marks.inMs ?? 0), width: percent((marks.outMs ?? (marks.inMs === null ? 0 : durationMs)) - (marks.inMs ?? 0)) }} />
        )}
      </div>
      <span className="seekbar__thumb" style={{ left: percent(timeMs) }} />
      {hover && (
        <div className="seekbar__preview" style={{ left: `clamp(84px, ${hover.x}px, calc(100% - 84px))` }}>
          {preview && preview !== failedUrl && <img src={preview} alt="" onError={() => setFailedUrl(preview)} />}
          <span>{formatTimestamp(hover.timeMs)}</span>
        </div>
      )}
    </div>
  )
}
