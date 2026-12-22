import { memo, useEffect, useState, type ReactNode } from 'react'
import { LuChevronLeft, LuChevronRight, LuEyeOff, LuPause, LuPlay } from 'react-icons/lu'
import type { Beat } from '../api/types'
import { Nightscape } from './Nightscape'

const Artwork = memo(function Artwork({ src }: { src?: string }) {
  const [loaded, setLoaded] = useState<string>()
  const [failed, setFailed] = useState<string>()
  useEffect(() => {
    if (!src) {
      setLoaded(undefined)
      return
    }
    const image = new Image()
    image.onload = () => setLoaded(src)
    image.onerror = () => setFailed(src)
    image.src = src
    return () => {
      image.onload = null
      image.onerror = null
    }
  }, [src])
  const displayed = src && loaded
  const [back, setBack] = useState<string>()
  return (
    <div className="art">
      <Nightscape />
      {back && displayed && back !== displayed && <img src={back} alt="" />}
      {displayed && (
        <img
          key={displayed}
          className="fade"
          src={displayed}
          alt="장면 일러스트"
          onAnimationEnd={() => setBack(displayed)}
        />
      )}
      {failed && failed === src && <small className="broken">그림을 불러올 수 없습니다.</small>}
    </div>
  )
})

export interface Playback {
  previous?: () => void
  next?: () => void
  speed: number
  startAtEnd?: boolean
}

interface ReaderProps {
  beats: Beat[]
  src?: string
  top: ReactNode
  overlay?: ReactNode
  playback?: Playback
  paused?: boolean
  waiting?: boolean
  shortcut?: (key: string) => void
  input?: (open: boolean) => ReactNode
  forceOpen?: boolean
  onInputToggle?: () => void
}

export function Reader({
  beats,
  src,
  top,
  overlay,
  playback,
  paused,
  waiting,
  shortcut,
  input,
  forceOpen,
  onInputToggle,
}: ReaderProps) {
  const [hidden, hide] = useState(false)
  const [idle, setIdle] = useState(false)
  useEffect(() => {
    let timeout: number
    function wake() {
      setIdle(false)
      window.clearTimeout(timeout)
      timeout = window.setTimeout(() => setIdle(true), 4500)
    }
    wake()
    window.addEventListener('pointermove', wake)
    window.addEventListener('keydown', wake)
    return () => {
      window.clearTimeout(timeout)
      window.removeEventListener('pointermove', wake)
      window.removeEventListener('keydown', wake)
    }
  }, [])
  const [auto, setAuto] = useState(false)
  const [cursor, move] = useState({ scene: '', index: 0 })
  const scene = beats[0]?.id ?? ''
  const changed = cursor.scene !== scene
  const index = changed
    ? playback?.startAtEnd
      ? beats.length - 1
      : 0
    : Math.max(0, Math.min(cursor.index, beats.length - 1))
  if (changed) move({ scene, index })
  const beat = beats[index]
  const last = index >= beats.length - 1
  const canAdvance = !last || !!playback?.next
  const open = !!forceOpen || last
  const next = playback?.next
  function advance() {
    if (!last) move({ scene, index: index + 1 })
    else if (next) next()
    else if (input) document.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus()
  }
  function back() {
    if (index > 0) move({ scene, index: index - 1 })
    else playback?.previous?.()
  }
  const speed = playback?.speed ?? 1
  useEffect(() => {
    if (!auto || paused || waiting || hidden || !beat) return
    if (!canAdvance) {
      setAuto(false)
      return
    }
    const timer = window.setTimeout(
      () => {
        if (last) next?.()
        else move({ scene, index: index + 1 })
      },
      (1300 + beat.text_ko.length * 95) / speed,
    )
    return () => window.clearTimeout(timer)
  }, [auto, paused, waiting, hidden, beat, canAdvance, last, next, scene, index, speed])

  useEffect(() => {
    function keys(event: KeyboardEvent) {
      const target = event.target
      if (
        event.isComposing ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        (target instanceof HTMLElement && target.closest('input,textarea,select,[contenteditable],dialog'))
      )
        return
      const key = event.key.toLowerCase()
      if (paused) {
        if (key === 'escape') shortcut?.(key)
        return
      }
      if (key === 'h' || (key === 'escape' && hidden)) hide(!hidden)
      else if (hidden || waiting) return
      else if ([' ', 'enter', 'arrowright'].includes(key)) {
        if (
          key !== 'arrowright' &&
          target instanceof HTMLElement &&
          target.closest('button:focus-visible,a:focus-visible')
        )
          return
        advance()
      } else if (key === 'arrowleft') back()
      else if (key === 'a') setAuto(!auto)
      else if (['l', 'c', 'escape'].includes(key)) shortcut?.(key)
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })

  return (
    <main
      className={
        'stage' +
        (idle && !paused ? ' idle' : '') +
        (hidden ? ' hidden-ui' : '') +
        (waiting ? ' waiting' : '')
      }
      onContextMenu={(event) => {
        if (paused || (event.target as Element).closest('textarea,input,select')) return
        event.preventDefault()
        hide(!hidden)
      }}
    >
      <div
        className="screen"
        onClick={() => {
          if (hidden) hide(false)
          else if (!waiting && !paused) advance()
        }}
      >
        <Artwork src={src} />
      </div>
      {!hidden && (
        <>
          {top}
          <div className="lower stack">
            {overlay}
            {!waiting && (beat || input) && (
              <section className="dialogue">
                {beat && (
                  <>
                    <div className="words" key={beat.id} aria-live="polite" onClick={advance}>
                      {beat.kind === 'dialogue' ? (
                        <>
                          <div className="row">
                            <b>{beat.speaker_name || beat.speaker_id}</b>
                            <small>{beat.delivery_cue_ko}</small>
                          </div>
                          <p>“{beat.text_ko.replace(/^[“"]|[”"]$/g, '')}”</p>
                        </>
                      ) : (
                        <p className="narration">{beat.text_ko}</p>
                      )}
                    </div>
                    <div className="row tools wrap">
                      <span className="dots" aria-hidden>
                        {beats.map((b, i) => (
                          <i key={b.id} className={i <= index ? 'filled' : ''} />
                        ))}
                      </span>
                      <small>
                        비트 {index + 1} / {beats.length}
                      </small>
                      <button
                        className="ghost push"
                        aria-pressed={auto}
                        title="자동 진행 (A)"
                        onClick={() => setAuto(!auto)}
                      >
                        {auto ? <LuPause /> : <LuPlay />}자동 진행
                      </button>
                      <button className="ghost" title="UI 숨김 (H)" onClick={() => hide(true)}>
                        <LuEyeOff />
                        UI 숨김
                      </button>
                      {input && !last && (
                        <button className="ghost" aria-expanded={open} onClick={onInputToggle}>
                          {open ? '입력 닫기' : '입력 열기'}
                        </button>
                      )}
                      <button className="ghost" disabled={!index && !playback?.previous} onClick={back}>
                        <LuChevronLeft />
                        이전
                      </button>
                      <button disabled={!canAdvance} onClick={advance}>
                        다음
                        <LuChevronRight />
                      </button>
                    </div>
                  </>
                )}
                {input?.(open)}
              </section>
            )}
          </div>
        </>
      )}
    </main>
  )
}
