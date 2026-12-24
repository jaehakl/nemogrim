import { useEffect, useRef, useState } from 'react'
import { FiArrowLeft, FiArrowRight, FiArrowUp, FiChevronRight, FiEye, FiEyeOff, FiMonitor, FiRefreshCw, FiSettings, FiStar } from 'react-icons/fi'
import { crumbs } from '../lib/paths'
import { usePreference } from '../lib/preferences'
import { useStore } from '../lib/store'
import { goBack, goForward, goUp, navigate, refresh, setFilter, toggleHidden } from '../state/explorer'
import { favorites, isFavorite, toggleFavorite } from '../state/favorites'
import { openFolderMenu, openInTab } from '../state/files'
import { showSettings } from '../state/layout'
import { useTab } from '../state/workspace'

export function PathBar() {
  const { path, back, forward, filter } = useTab((tab) => tab)
  const showHidden = usePreference('showHidden')[0]
  const pinned = useStore(favorites, (state) => isFavorite(path, state.items))
  const [typing, setTyping] = useState<string | null>(null)
  const trail = useRef<HTMLDivElement>(null)
  // 경로가 길면 지금 폴더 쪽이 보이게 한다.
  // 새 Chromium의 scrollTo는 Promise를 돌려주므로 effect의 반환값이 되지 않게 한다.
  useEffect(() => { void trail.current?.scrollTo({ left: 10_000 }) }, [path, typing])

  return (
    <header className="toolbar">
      <button type="button" className="icon-btn" title="뒤로 (Alt+←)" aria-label="뒤로" disabled={!back.length} onClick={goBack}><FiArrowLeft /></button>
      <button type="button" className="icon-btn" title="앞으로 (Alt+→)" aria-label="앞으로" disabled={!forward.length} onClick={goForward}><FiArrowRight /></button>
      <button type="button" className="icon-btn" title="상위 폴더 (Backspace)" aria-label="상위 폴더" disabled={!path} onClick={goUp}><FiArrowUp /></button>
      <button type="button" className="icon-btn" title="새로 고침 (F5)" aria-label="새로 고침" onClick={() => void refresh()}><FiRefreshCw /></button>
      {typing === null ? (
        <div ref={trail} className="crumbs" onClick={(event) => event.target === event.currentTarget && setTyping(path)}>
          <button type="button" className="crumb" onClick={() => navigate('')}><FiMonitor />내 PC</button>
          {crumbs(path).map((crumb) => (
            <span key={crumb.path} className="crumbs__part">
              <FiChevronRight />
              <button type="button" className="crumb" data-drop={crumb.path} onClick={() => navigate(crumb.path)} onAuxClick={(event) => event.button === 1 && openInTab(crumb.path)} onContextMenu={(event) => void openFolderMenu({ path: crumb.path, isDir: true }, event.clientX, event.clientY)}>{crumb.name}</button>
            </span>
          ))}
        </div>
      ) : (
        <input
          className="field crumbs" type="text" autoFocus value={typing} aria-label="폴더 경로" spellCheck={false}
          onFocus={(event) => event.target.select()} onChange={(event) => setTyping(event.target.value)} onBlur={() => setTyping(null)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setTyping(null)
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
            const target = typing.trim().replace(/^"|"$/g, '').replaceAll('/', '\\')
            setTyping(null)
            navigate(/^[a-z]:$/i.test(target) ? `${target}\\` : target.length > 3 ? target.replace(/\\+$/, '') : target)
          }}
        />
      )}
      <button type="button" className="icon-btn" title={pinned ? '즐겨찾기에서 제거' : '즐겨찾기에 추가'} aria-label="즐겨찾기" aria-pressed={pinned} disabled={!path} onClick={() => toggleFavorite(path)}><FiStar /></button>
      <input className="field toolbar__filter" type="search" value={filter} placeholder="이름으로 거르기" aria-label="이름으로 거르기" onChange={(event) => setFilter(event.target.value)} />
      <button type="button" className="icon-btn" title="숨긴 항목 표시" aria-label="숨긴 항목 표시" aria-pressed={showHidden} onClick={toggleHidden}>{showHidden ? <FiEye /> : <FiEyeOff />}</button>
      <button type="button" className="icon-btn" title="설정 (Ctrl+,)" aria-label="설정" onClick={() => showSettings(true)}><FiSettings /></button>
    </header>
  )
}
