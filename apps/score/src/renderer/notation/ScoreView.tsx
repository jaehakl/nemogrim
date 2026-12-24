import { useEffect, useRef, useState } from 'react'
import { songEnd, soundingEnd, type Song } from '@shared/song'
import { engine, player } from '../audio/player'
import { errorText } from '../lib/api'
import { usePreference } from '../lib/preferences'
import { useStore } from '../lib/store'
import { editor, selectNotes, selectTrack } from '../state/editor'
import { view } from '../state/view'
import { Engraver } from './engraver'

const REDRAW_DELAY = 350

/** 보이는 쪽만 그린다. */
function Page({ engraver, version, number }: { engraver: Engraver; version: number; number: number }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let alive = true
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      engraver.page(number).then((svg) => {
        // 악보 엔진이 만든 SVG. 제목 같은 글자는 엔진이 안전하게 바꿔 넣는다.
        if (alive && ref.current) ref.current.innerHTML = svg
      }, () => {})
    }, { rootMargin: '600px' })
    observer.observe(ref.current!)
    return () => {
      alive = false
      observer.disconnect()
    }
  }, [engraver, version, number])
  return <div ref={ref} className="sheet" aria-label={`${number}쪽`} />
}

export function ScoreView() {
  const song = useStore(editor, (state) => state.song)
  const title = useStore(editor, (state) => state.title)
  const [part, setPart] = useState<string>('')
  const [zoom, setZoom] = usePreference('scoreZoom', 900)
  const [engraver, setEngraver] = useState<Engraver | null>(null)
  const [drawn, setDrawn] = useState<{ pages: number; version: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(true)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const created = new Engraver()
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Worker는 화면이 붙어 있는 동안만 살아 있다.
    setEngraver(created)
    return () => created.close()
  }, [])

  const tracks = song?.tracks
  const chosen = tracks?.some((track) => track.id === part) ? part : ''
  useEffect(() => {
    if (!engraver || !song) return
    let alive = true
    const timer = setTimeout(() => {
      setBusy(true)
      const shown: Song = { ...song, tracks: song.tracks.filter((track) => (chosen ? track.id === chosen : track.notes.length > 0)) }
      if (!shown.tracks.length) {
        setDrawn(null)
        setBusy(false)
        return
      }
      engraver.load(shown, title, songEnd(song)).then((pages) => {
        if (!alive) return
        setDrawn((previous) => ({ pages, version: (previous?.version ?? 0) + 1 }))
        setError(null)
      }, (reason: unknown) => {
        if (alive) setError(errorText(reason))
      }).finally(() => {
        if (alive) setBusy(false)
      })
    }, REDRAW_DELAY)
    return () => {
      alive = false
      clearTimeout(timer)
    }
    // 음량처럼 악보에 보이지 않는 변화까지 다시 그려도 350ms에 한 번이다.
  }, [engraver, song, title, chosen])

  // 나고 있는 음표에 색을 칠하고 따라간다.
  useEffect(() => {
    let frame = 0
    let last = 0
    let lit: Element[] = []
    const update = (time: number) => {
      frame = requestAnimationFrame(update)
      if (time - last < 60) return
      last = time
      for (const element of lit) element.classList.remove('sounding')
      lit = []
      const { song: current } = editor.get()
      if (!player.get().playing || !current || !box.current) return
      const tick = engine.tick()
      for (const track of current.tracks) {
        for (const note of track.notes) {
          if (note.tick > tick) break
          if (soundingEnd(note, track.pedals) <= tick) continue
          for (let segment = 0; ; segment += 1) {
            const element = document.getElementById(segment ? `${note.id}.${segment}` : note.id)
            if (!element) break
            element.classList.add('sounding')
            lit.push(element)
          }
        }
      }
      const area = box.current.getBoundingClientRect()
      const place = lit[0]?.getBoundingClientRect()
      if (place && (place.top < area.top + 40 || place.bottom > area.bottom - 80)) {
        box.current.scrollBy({ top: place.top - area.top - area.height * 0.25, behavior: 'smooth' })
      }
    }
    frame = requestAnimationFrame(update)
    return () => cancelAnimationFrame(frame)
  }, [])

  if (!song) return null
  return (
    <div className="score">
      <div className="score__bar">
        <select className="field field--select" aria-label="보여 줄 파트" value={chosen} onChange={(event) => setPart(event.target.value)}>
          <option value="">총보 (모든 트랙)</option>
          {song.tracks.map((track) => <option key={track.id} value={track.id}>{track.name}</option>)}
        </select>
        <label className="volume" title="악보 크기">크기 <input type="range" min={500} max={1800} step={50} value={zoom} aria-label="악보 크기" onChange={(event) => setZoom(Number(event.target.value))} /></label>
        <span className="muted">음표를 누르면 그 음부터 듣고, 두 번 누르면 피아노 롤에서 고칩니다. 모든 악기는 실음으로 적습니다.</span>
        {busy && <span className="spinner spinner--small" aria-label="악보 그리는 중" />}
      </div>
      <div
        ref={box} className="score__pages"
        onClick={(event) => {
          const found = findNote(event.target, song)
          if (found) engine.seek(found.note.tick)
        }}
        onDoubleClick={(event) => {
          const found = findNote(event.target, song)
          if (!found) return
          selectTrack(found.track.id)
          selectNotes([found.note.id])
          view.set({ tab: 'roll', reveal: { tick: found.note.tick, pitch: found.note.pitch } })
        }}
      >
        {error && <div className="banner">{error}</div>}
        {engraver && drawn && Array.from({ length: drawn.pages }, (_, index) => (
          <div key={index} className="score__page" style={{ width: zoom }}><Page engraver={engraver} version={drawn.version} number={index + 1} /></div>
        ))}
        {!drawn && !busy && !error && <div className="empty"><strong>아직 음표가 없습니다</strong><p>피아노 롤에서 음표를 넣으면 여기에 악보로 보입니다.</p></div>}
      </div>
    </div>
  )
}

function findNote(target: EventTarget, song: Song) {
  const id = (target as Element).closest('g.note')?.id.split('.')[0]
  if (!id) return null
  for (const track of song.tracks) {
    const note = track.notes.find((item) => item.id === id)
    if (note) return { track, note }
  }
  return null
}
