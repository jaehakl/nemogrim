import { useRef, useSyncExternalStore } from 'react'
import { FiRefreshCw, FiStar } from 'react-icons/fi'
import { Splitter } from '../components/Splitter'
import { api } from '../lib/api'
import { usePreference } from '../lib/preferences'
import { useStore } from '../lib/store'
import { attempt } from '../state/feedback'
import { account, library } from '../state/library'
import { openHome } from './actions'
import { HomeDialog } from './home/HomeDialog'
import { DetailsDialog } from './library/DetailsDialog'
import { Sidebar } from './library/Sidebar'
import { TracksView } from './library/TracksView'
import { DuplicatesDialog } from './playlist/DuplicatesDialog'
import { PickerDialog } from './playlist/PickerDialog'
import { SmartDialog } from './rules/SmartDialog'
import { SearchView } from './search/SearchView'
import { StatsView } from './stats/StatsView'
import { show, ui, viewKey } from './state'

/** 플레이어와 폭을 맞춘 것처럼 좁으면 재생목록을 곡 목록 위에 쌓는다. manager.css의 기준과 같아야 한다. */
const narrow = window.matchMedia('(max-width: 600px)')
const watchNarrow = (changed: () => void) => {
  narrow.addEventListener('change', changed)
  return () => narrow.removeEventListener('change', changed)
}

function AccountBar() {
  const { status, syncing, error } = useStore(account, (state) => state)
  if (status === 'signedOut') {
    return <div className="notice"><span>유튜브 뮤직에 로그인하면 내 재생목록을 불러옵니다.</span><button type="button" className="btn btn--primary" onClick={() => attempt(api.login)}>로그인</button></div>
  }
  if (status === 'unavailable') {
    return <div className="notice"><span>이 계정으로는 유튜브 뮤직을 열 수 없습니다. Premium 구독이 있는 계정인지 확인하세요.</span><button type="button" className="btn" onClick={() => attempt(api.logout)}>다른 계정으로</button></div>
  }
  if (error && !syncing) {
    return <div className="notice notice--error"><span>동기화하지 못했습니다: {error}</span><button type="button" className="btn" onClick={() => attempt(api.sync)}>다시 시도</button></div>
  }
  return null
}

function Content() {
  const view = useStore(ui, (state) => state.view)
  const title = useStore(library, (state) => (view.type === 'playlist' ? state.playlistById.get(view.id)?.title : view.type === 'smart' ? state.smartById.get(view.id)?.title : undefined))
  if (view.type === 'stats') return <StatsView />
  if (view.type === 'search') return <SearchView />
  return <TracksView key={viewKey(view)} view={view} title={title ?? (view.type === 'queue' ? '재생 대기열' : view.type === 'all' ? '모든 곡' : view.type === 'history' ? '재생 기록' : '삭제된 목록')}
    toolbar={view.type === 'history' && (
      <div className="segments" role="group" aria-label="기록 종류">
        {([[false, '전체'], [true, '추천곡']] as const).map(([suggested, label]) => (
          <button key={label} type="button" className="key" aria-pressed={view.suggested === suggested} onClick={() => show({ type: 'history', suggested })}>{label}</button>
        ))}
      </div>
    )} />
}

export function LibraryPanel() {
  const body = useRef<HTMLDivElement>(null)
  const [side, setSide] = usePreference('sidebar', 210)
  const [sideHeight, setSideHeight] = usePreference('sidebarHeight', 180)
  const stacked = useSyncExternalStore(watchNarrow, () => narrow.matches)
  const syncing = useStore(account, (state) => state.syncing)
  const online = useStore(account, (state) => state.status === 'ready')
  const { picker, smart, duplicates, details, home } = useStore(ui, (state) => state)
  return (
    <div className="manager">
      <header className="titlebar manager__header">
        <h2>LIBRARY</h2>
        <button type="button" title="추천 고르기" aria-label="추천 고르기" onClick={openHome}><FiStar /></button>
        <button type="button" title="지금 동기화" aria-label="지금 동기화" className={syncing ? 'is-syncing' : ''} disabled={!online || syncing} onClick={() => attempt(api.sync)}><FiRefreshCw /></button>
        <button type="button" title="보관함 접기" aria-label="보관함 접기" onClick={() => attempt(api.toggleManager)}>▴</button>
      </header>
      <AccountBar />
      <div ref={body} className="manager__body" style={stacked
        ? { gridTemplateRows: `min(${sideHeight}px, 45%) 6px minmax(0, 1fr)`, gridTemplateColumns: 'minmax(0, 1fr)' }
        : { gridTemplateColumns: `${side}px 6px minmax(0, 1fr)` }}>
        <Sidebar />
        {stacked
          ? <Splitter axis="y" value={sideHeight} min={60} max={() => Math.round((body.current?.clientHeight ?? 0) * 0.45)} onChange={setSideHeight} label="재생목록 높이" />
          : <Splitter axis="x" value={side} min={150} max={() => 420} onChange={setSide} label="보관함 너비" />}
        <Content />
      </div>
      {picker && <PickerDialog request={picker} />}
      {smart && <SmartDialog initial={smart} />}
      {duplicates && <DuplicatesDialog scope={duplicates} />}
      {details && <DetailsDialog ids={details} />}
      {home && <HomeDialog />}
    </div>
  )
}
