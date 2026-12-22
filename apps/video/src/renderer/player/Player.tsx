import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import {
  FiCamera, FiFastForward, FiHelpCircle, FiMaximize, FiMinimize, FiMinimize2, FiMusic, FiPause, FiPlay, FiPlus, FiRepeat, FiRewind,
  FiShuffle, FiSkipBack, FiSkipForward, FiSliders, FiStar, FiType, FiVolume2, FiVolumeX, FiX,
} from 'react-icons/fi'
import { formatDuration, formatTimestamp } from '@shared/format'
import { cueTextAt } from '@shared/subtitles'
import { TimeField } from '../components/fields'
import { MenuButton, type MenuEntry } from '../components/Menu'
import { Modal } from '../components/Modal'
import { useStore } from '../lib/store'
import { draftFavorite } from '../library/actions'
import { attempt } from '../state/feedback'
import { library } from '../state/library'
import {
  clearMarks, engine, markedRange, player, playNeighbor, segmentsOf, setFullscreen, setMark, setMini, toggleShuffle, useEngine, videoElements,
} from '../state/player'
import { SeekBar } from './SeekBar'
import { addSelectionToEdit, announceRepeat, jumpClip, saveSnapshot, shortcutHelp, SHORTCUTS, usePlayerShortcuts } from './shortcuts'
import {
  followVideo, pickSubtitleFile, scaleSubtitles, selectSubtitle, setSubtitlesEnabled, shiftSubtitles, subtitles,
} from './subtitleStore'
import { DEFAULT_VIEW, isDefaultView, view, type ViewState } from './view'

const RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]

function useCurrentVideo() {
  const target = useStore(player, (state) => state.target)
  const index = useEngine((state) => state.index)
  const videoById = useStore(library, (state) => state.videoById)
  const segment = segmentsOf(target)[index]
  return segment ? (videoById.get(segment.video.id) ?? null) : null
}

function videoStyle({ rotation, flipX, zoom, aspect }: ViewState, box: { width: number; height: number }): CSSProperties {
  const sideways = rotation % 180 === 90
  // 옆으로 돌리면 가로세로를 바꾼 상자에 맞춘 뒤 회전한다.
  const width = sideways ? box.height : box.width
  const height = sideways ? box.width : box.height
  let frame = { width, height }
  if (aspect !== 'auto' && aspect !== 'cover') {
    const [x, y] = aspect.split('/').map(Number)
    frame = width / height > x / y ? { width: (height * x) / y, height } : { width, height: (width * y) / x }
  }
  return {
    width: frame.width, height: frame.height,
    objectFit: aspect === 'auto' ? 'contain' : aspect === 'cover' ? 'cover' : 'fill',
    transform: `translate(-50%, -50%) rotate(${rotation}deg) scale(${zoom * (flipX ? -1 : 1)}, ${zoom})`,
  }
}

function Stage({ children }: { children: ReactNode }) {
  const host = useRef<HTMLDivElement>(null)
  const state = useStore(view, (value) => value)

  useEffect(() => {
    const element = host.current!
    element.append(...videoElements)
    const layout = () => {
      const { visibility: _first, ...style } = videoStyle(view.get(), { width: element.clientWidth, height: element.clientHeight })
      for (const video of videoElements) {
        Object.assign(video.style, { ...style, width: `${style.width}px`, height: `${style.height}px` })
      }
    }
    layout()
    const observer = new ResizeObserver(layout)
    observer.observe(element)
    const stop = view.subscribe(layout)
    return () => {
      observer.disconnect()
      stop()
    }
  }, [])

  return <div ref={host} className="stage" data-zoomed={state.zoom > 1 || undefined}>{children}</div>
}

function Subtitle({ videoId }: { videoId: number | null }) {
  const state = useStore(subtitles, (value) => value)
  const text = useEngine(() => {
    const source = state.enabled && state.cues.length ? engine.source() : null
    return source && source.segment.video.id === state.videoId ? cueTextAt(state.cues, source.timeMs - state.offsetMs) : ''
  })
  useEffect(() => attempt(() => followVideo(videoId)), [videoId])
  if (!text) return null
  return <div className="subtitle" style={{ '--subtitle-scale': state.scale } as CSSProperties}><span>{text}</span></div>
}

function TimeDisplay() {
  const timeMs = useEngine((state) => Math.floor(state.timeMs / 100) * 100)
  const durationMs = useEngine((state) => state.durationMs)
  const [editing, setEditing] = useState(false)
  if (editing) {
    return (
      <span className="time" onBlur={() => setEditing(false)} ref={(element) => {
        if (element && !element.contains(document.activeElement)) element.querySelector('input')?.focus()
      }}>
        <TimeField label="이동할 시각" valueMs={timeMs} minMs={0} maxMs={durationMs} onCommit={(value) => engine.seek(value)} />
      </span>
    )
  }
  return (
    <button type="button" className="time" title="눌러서 이동할 시각 입력" onClick={() => {
      engine.pause()
      setEditing(true)
    }}><strong>{formatDuration(timeMs)}</strong> / {formatDuration(durationMs)}</button>
  )
}

function Volume() {
  const volume = useEngine((state) => state.volume)
  const muted = useEngine((state) => state.muted)
  return (
    <div className="volume">
      <button type="button" className="icon-btn" title="음소거 (M)" aria-label="음소거" aria-pressed={muted} onClick={() => engine.setMuted(!muted)}>{muted || !volume ? <FiVolumeX /> : <FiVolume2 />}</button>
      <input type="range" min={0} max={1} step={0.01} value={muted ? 0 : volume} aria-label="음량" title={`음량 ${Math.round(volume * 100)}%`}
        style={{ '--value': `${(muted ? 0 : volume) * 100}%` } as CSSProperties}
        onChange={(event) => engine.setVolume(Number(event.target.value))} onKeyDown={(event) => event.preventDefault()} />
    </div>
  )
}

function subtitleMenu(): MenuEntry[] {
  const { sources, selected, enabled, scale, offsetMs } = subtitles.get()
  return [
    { label: '자막 끄기', checked: !enabled || !selected, run: () => setSubtitlesEnabled(false) },
    ...sources.map((source) => ({
      label: source.label, checked: enabled && selected === source.key, run: () => attempt(async () => {
        setSubtitlesEnabled(true)
        await selectSubtitle(source.key)
      }),
    })),
    { label: '자막 파일 열기…', run: () => attempt(pickSubtitleFile) },
    'separator',
    { label: `싱크 0.5초 빠르게 (Z)`, run: () => shiftSubtitles(-500) },
    { label: `싱크 0.5초 느리게 (X) · 현재 ${(offsetMs / 1000).toFixed(1)}초`, run: () => shiftSubtitles(500) },
    { label: `글자 크게 · 현재 ${Math.round(scale * 100)}%`, run: () => scaleSubtitles(0.1) },
    { label: '글자 작게', run: () => scaleSubtitles(-0.1) },
  ]
}

function viewMenu(): MenuEntry[] {
  const state = view.get()
  const aspects: [ViewState['aspect'], string][] = [['auto', '원본 비율'], ['16/9', '16:9'], ['4/3', '4:3'], ['21/9', '21:9'], ['cover', '화면 가득 채우기']]
  return [
    { label: '오른쪽으로 90° 회전', run: () => view.set({ rotation: ((state.rotation + 90) % 360) as ViewState['rotation'] }) },
    { label: '좌우 반전', checked: state.flipX, run: () => view.set({ flipX: !state.flipX }) },
    { label: `확대 · 현재 ${Math.round(state.zoom * 100)}%`, run: () => view.set({ zoom: Math.min(4, state.zoom + 0.25) }) },
    { label: '축소', run: () => view.set({ zoom: Math.max(0.5, state.zoom - 0.25) }) },
    'separator',
    ...aspects.map(([aspect, label]) => ({ label, checked: state.aspect === aspect, run: () => view.set({ aspect }) })),
    'separator',
    { label: '처음 상태로', disabled: isDefaultView(state), run: () => view.set(DEFAULT_VIEW) },
  ]
}

function RangeControls() {
  // 구간 버튼의 활성 상태는 표시와 전체 길이에 따라 달라진다.
  const marks = useStore(player, (state) => state.marks)
  const durationMs = useEngine((state) => state.durationMs)
  const isEdit = useStore(player, (state) => state.target?.type === 'edit')
  const range = markedRange()
  const hasMarks = marks.inMs !== null || marks.outMs !== null
  return (
    <div className="range" role="group" aria-label="구간">
      <button type="button" className="btn btn--small" title="구간 시작 지정 (I)" onClick={() => setMark('in')}><kbd>I</kbd> 시작</button>
      <button type="button" className="btn btn--small" title="구간 끝 지정 (O)" onClick={() => setMark('out')}><kbd>O</kbd> 끝</button>
      {hasMarks && (
        <span className="range__value">
          <TimeField label="구간 시작" valueMs={marks.inMs ?? 0} minMs={0} maxMs={(marks.outMs ?? durationMs) - 100} onCommit={(value) => setMark('in', value)} />
          ~
          <TimeField label="구간 끝" valueMs={marks.outMs ?? durationMs} minMs={(marks.inMs ?? 0) + 100} maxMs={durationMs} onCommit={(value) => setMark('out', value)} />
          {range && <small>{formatTimestamp(range.endMs - range.startMs)}</small>}
          <button type="button" className="icon-btn icon-btn--small" title="구간 해제 (Esc)" aria-label="구간 해제" onClick={clearMarks}><FiX /></button>
        </span>
      )}
      <button type="button" className="btn btn--small" title={`${range ? '구간' : '전체'}을 즐겨찾기로 등록 (B)`} onClick={draftFavorite}><FiStar /> 즐겨찾기</button>
      {!isEdit && <button type="button" className="btn btn--small btn--primary" title={`${range ? '구간' : '전체'}을 편집본에 넣기 (E)`} onClick={addSelectionToEdit}><FiPlus /> 편집본에 넣기</button>}
    </div>
  )
}

export function Player({ listToggle }: { listToggle: ReactNode }) {
  const target = useStore(player, (state) => state.target)
  const { repeat, shuffle, mini, fullscreen, audioIndex } = useStore(player, (state) => state)
  const playing = useEngine((state) => state.playing)
  const waiting = useEngine((state) => state.waiting)
  const error = useEngine((state) => state.error)
  const rate = useEngine((state) => state.rate)
  const durationMs = useEngine((state) => state.durationMs)
  const subtitleOn = useStore(subtitles, (state) => state.enabled && state.cues.length > 0)
  const viewChanged = useStore(view, (state) => !isDefaultView(state))
  const helpOpen = useStore(shortcutHelp, (state) => state.open)
  const video = useCurrentVideo()
  const [idle, setIdle] = useState(false)
  const idleTimer = useRef(0)
  const clickTimer = useRef(0)
  usePlayerShortcuts()

  useEffect(() => view.set(DEFAULT_VIEW), [target])
  useEffect(() => () => clearTimeout(idleTimer.current), [])

  const solo = mini || fullscreen
  function wake() {
    setIdle(false)
    clearTimeout(idleTimer.current)
    idleTimer.current = window.setTimeout(() => setIdle(true), 2500)
  }

  const problem = video?.missing ? `원본 파일을 찾을 수 없습니다: ${video.fileName}`
    : video?.status === 'failed' ? `열 수 없는 파일입니다. ${video.error ?? ''}` : error
  const failedTarget = useStore(library, (state) => (target?.type === 'video' ? state.videoById.get(target.id) : undefined))
  const message = problem ?? (failedTarget?.status === 'failed' ? `열 수 없는 파일입니다. ${failedTarget.error ?? ''}` : null)

  return (
    <section className={`player${solo && idle && playing ? ' player--idle' : ''}`} aria-label="플레이어" onPointerMove={wake}>
      <div
        className="player__screen"
        onClick={(event) => {
          if (event.target instanceof Element && event.target.closest('button')) return
          // 더블클릭(전체화면)과 구분하기 위해 잠깐 기다린다.
          clearTimeout(clickTimer.current)
          if (event.detail === 1) clickTimer.current = window.setTimeout(() => engine.toggle(), 220)
        }}
        onDoubleClick={() => {
          clearTimeout(clickTimer.current)
          if (mini) setMini(false)
          else if (target) setFullscreen(!fullscreen)
        }}
        onWheel={(event) => {
          if (target) engine.setVolume(engine.getState().volume - Math.sign(event.deltaY) * 0.05)
        }}
      >
        <Stage>
          {video?.kind === 'audio' && <div className="stage__audio"><FiMusic /><strong>{video.title}</strong></div>}
          <Subtitle videoId={video?.id ?? null} />
          {waiting && !message && <span className="spinner stage__spinner" />}
          {message && <div className="stage__message" role="alert">{message}</div>}
          {!target && <div className="stage__message stage__message--hint">왼쪽 목록에서 영상을 선택하세요</div>}
          {target?.type === 'edit' && !durationMs && !message && (
            <div className="stage__message stage__message--hint">비어 있는 편집 영상입니다. 원본 영상을 재생해 구간을 넣거나, 목록에서 타임라인으로 끌어다 놓으세요.</div>
          )}
        </Stage>
        {mini && <button type="button" className="icon-btn mini-exit" title="원래 창으로 (T)" aria-label="원래 창으로" onClick={() => setMini(false)}><FiMaximize /></button>}
      </div>

      <div className="controls">
        <SeekBar />
        <div className="controls__row">
          {listToggle}
          <button type="button" className="icon-btn" title="이전 항목 (PgUp)" aria-label="이전 항목" onClick={() => playNeighbor(-1)}><FiSkipBack /></button>
          {target?.type === 'edit' && <button type="button" className="icon-btn" title="이전 클립" aria-label="이전 클립" onClick={() => jumpClip(-1)}><FiRewind /></button>}
          <button type="button" className="icon-btn icon-btn--play" title="재생 / 일시정지 (Space)" aria-label={playing ? '일시정지' : '재생'} disabled={!durationMs} onClick={() => engine.toggle()}>{playing ? <FiPause /> : <FiPlay />}</button>
          {target?.type === 'edit' && <button type="button" className="icon-btn" title="다음 클립" aria-label="다음 클립" onClick={() => jumpClip(1)}><FiFastForward /></button>}
          <button type="button" className="icon-btn" title="다음 항목 (PgDn)" aria-label="다음 항목" onClick={() => playNeighbor(1)}><FiSkipForward /></button>
          <Volume />
          <TimeDisplay />
          <span className="controls__space" />
          <button type="button" className={`icon-btn${repeat === 'off' ? '' : ' icon-btn--on'}`} title="반복 방식 (R)" aria-label="반복 방식" onClick={announceRepeat}>
            <FiRepeat />{repeat !== 'off' && <small>{{ one: '1', all: '전체', section: '구간' }[repeat]}</small>}
          </button>
          <button type="button" className={`icon-btn${shuffle ? ' icon-btn--on' : ''}`} title="무작위 순서" aria-label="무작위 순서" aria-pressed={shuffle} onClick={toggleShuffle}><FiShuffle /></button>
          <MenuButton label="재생 속도 ([ / ])" className="icon-btn icon-btn--text" up items={RATES.map((value) => ({ label: `${value}배`, checked: rate === value, run: () => engine.setRate(value) }))}>{rate}x</MenuButton>
          <MenuButton label="자막" className={`icon-btn${subtitleOn ? ' icon-btn--on' : ''}`} up items={subtitleMenu}><FiType /></MenuButton>
          {target?.type === 'video' && video && video.audioTracks.length > 1 && (
            <MenuButton label="음성 트랙" up items={video.audioTracks.map((track, order) => ({
              label: `${order + 1}. ${[track.language, track.title, track.codec].filter(Boolean).join(' · ')}`,
              checked: order === 0 ? audioIndex === null : audioIndex === track.index,
              run: () => {
                const index = order === 0 ? null : track.index
                player.set({ audioIndex: index })
                engine.setAudioTrack(index)
              },
            }))}><FiMusic /></MenuButton>
          )}
          <MenuButton label="화면 조정" className={`icon-btn${viewChanged ? ' icon-btn--on' : ''}`} up items={viewMenu}><FiSliders /></MenuButton>
          <button type="button" className="icon-btn" title="현재 화면 저장 (C)" aria-label="현재 화면 저장" disabled={video?.kind !== 'video'} onClick={saveSnapshot}><FiCamera /></button>
          <button type="button" className="icon-btn" title="단축키 (?)" aria-label="단축키" onClick={() => shortcutHelp.set({ open: true })}><FiHelpCircle /></button>
          <button type="button" className="icon-btn" title="항상 위 미니 창 (T)" aria-label="미니 창" aria-pressed={mini} disabled={!target} onClick={() => setMini(!mini)}><FiMinimize2 /></button>
          <button type="button" className="icon-btn" title="전체화면 (F)" aria-label="전체화면" aria-pressed={fullscreen} disabled={!target} onClick={() => setFullscreen(!fullscreen)}>{fullscreen ? <FiMinimize /> : <FiMaximize />}</button>
        </div>
        {target && durationMs > 0 && <RangeControls />}
      </div>

      {helpOpen && (
        <Modal title="단축키" wide onClose={() => shortcutHelp.set({ open: false })}>
          <div className="shortcut-help">
            {SHORTCUTS.map(([group, keys]) => (
              <section key={group}><h3>{group}</h3><dl>{keys.map(([key, label]) => <div key={key}><dt><kbd>{key}</kbd></dt><dd>{label}</dd></div>)}</dl></section>
            ))}
          </div>
        </Modal>
      )}
    </section>
  )
}
