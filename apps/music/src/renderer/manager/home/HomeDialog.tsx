import { useCallback, useEffect, useState } from 'react'
import { FiDisc, FiList, FiMusic, FiRadio, FiRefreshCw } from 'react-icons/fi'
import type { Home, HomeItem, HomeSection } from '@shared/types'
import { Modal } from '../../components/Modal'
import { api, errorText } from '../../lib/api'
import { useStore } from '../../lib/store'
import { attempt } from '../../state/feedback'
import { account } from '../../state/library'
import { show, ui } from '../state'

const ICON = { mix: FiRadio, playlist: FiList, album: FiDisc, song: FiMusic }
const HINT = { mix: '비슷한 곡이 계속 이어집니다', playlist: '재생목록 전체를 재생합니다', album: '앨범 전체를 재생합니다', song: '이 곡부터 비슷한 곡이 이어집니다' }
const FEW = 6

function Section({ section, starting, onPlay }: { section: HomeSection; starting: string | null; onPlay: (item: HomeItem) => void }) {
  const [open, setOpen] = useState(false)
  const { title, items } = section
  return (
    <section aria-label={title}>
      <h3>{title}{items.length > FEW && <button type="button" className="card__more" onClick={() => setOpen(!open)}>{open ? '접기' : `${items.length}개 모두 보기`}</button>}</h3>
      <ul>
        {items.slice(0, open ? items.length : FEW).map((item) => {
          const Icon = ICON[item.kind]
          return (
            <li key={item.id}>
              <button type="button" className="home__card" title={`${item.title}\n${HINT[item.kind]}`} disabled={starting !== null} aria-busy={starting === item.id} onClick={() => onPlay(item)}>
                {item.thumb ? <img src={item.thumb} alt="" loading="lazy" /> : <i><Icon /></i>}
                <span><strong>{item.title}</strong><small>{starting === item.id ? '불러오는 중…' : item.detail}</small></span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** 유튜브 뮤직 홈의 맞춤 믹스, 재생목록, 앨범, 곡을 골라 바로 재생한다. */
export function HomeDialog() {
  const online = useStore(account, (state) => state.status === 'ready')
  const [filter, setFilter] = useState<string | undefined>()
  const [filters, setFilters] = useState<Home['filters']>([])
  const [sections, setSections] = useState<HomeSection[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [starting, setStarting] = useState<string | null>(null)
  const [attemptCount, setAttemptCount] = useState(0)
  const close = useCallback(() => ui.set({ home: false }), [])

  useEffect(() => {
    if (!online) return
    let active = true
    api.getHome(filter).then((home) => {
      if (!active) return
      // 분위기를 고른 화면에는 필터가 빠져 있을 수 있어 처음 것을 계속 쓴다.
      setFilters((known) => (known.length ? known : home.filters))
      setSections(home.sections)
    }, (reason) => {
      if (active) setError(errorText(reason))
    })
    return () => {
      active = false
    }
  }, [online, filter, attemptCount])

  function reload(next: string | undefined) {
    setSections(null)
    setError(null)
    setFilter(next)
    setAttemptCount((count) => count + 1)
  }
  function play(item: HomeItem) {
    setStarting(item.id)
    setError(null)
    api.playHome(item).then(() => {
      close()
      show({ type: 'queue' })
    }, (reason) => {
      setStarting(null)
      setError(errorText(reason))
    })
  }

  return (
    <Modal title="추천 고르기" onClose={close} wide>
      {online && (
        <div className="home__filters" role="group" aria-label="분위기">
          {filters.length > 0 && <button type="button" className="key" aria-pressed={!filter} onClick={() => reload(undefined)}>전체</button>}
          {filters.map((item) => <button key={item.params} type="button" className="key" aria-pressed={filter === item.params} onClick={() => reload(item.params)}>{item.title}</button>)}
          <button type="button" className="icon-btn" title="새로 고침" aria-label="추천 새로 고침" disabled={!sections && !error} onClick={() => reload(filter)}><FiRefreshCw /></button>
        </div>
      )}
      {sections && error && <p className="warning" role="alert">재생하지 못했습니다: {error}</p>}
      <div className="screen home">
        {!online ? <div className="home__state">유튜브 뮤직에 로그인하면 추천을 볼 수 있습니다.<br /><button type="button" className="btn btn--primary" onClick={() => attempt(api.login)}>로그인</button></div>
          : !sections && error ? <div className="home__state" role="alert">추천을 불러오지 못했습니다: {error}<br /><button type="button" className="btn" onClick={() => reload(filter)}>다시 시도</button></div>
            : !sections ? <p className="home__state" role="status">추천을 불러오는 중…</p>
              : !sections.length ? <p className="home__state">재생할 수 있는 추천이 없습니다</p>
                : sections.map((section, index) => <Section key={`${index}-${section.title}`} section={section} starting={starting} onPlay={play} />)}
      </div>
    </Modal>
  )
}
