import { useEffect, useState, type PointerEvent } from 'react'
import { FiChevronRight } from 'react-icons/fi'
import { api, iconUrl } from '../lib/api'
import { contains, samePath } from '../lib/paths'
import { usePreference } from '../lib/preferences'
import { navigate } from '../state/explorer'
import { openInTab } from '../state/files'
import { useTab } from '../state/workspace'
import { arrange } from './sort'

interface BranchProps {
  name: string
  path: string
  icon: string
  depth: number
  /** 지금 폴더로 가는 길을 저절로 펼친다. */
  follow: boolean
  faded?: boolean
  index?: number
  onPointerDown?: (event: PointerEvent<HTMLElement>) => void
  skipClick?: () => boolean
  onMenu?: (x: number, y: number) => void
}

/** 펼칠 수 있는 폴더 한 줄과 그 하위 폴더 */
export function Branch({ name, path, icon, depth, follow, faded, index, onPointerDown, skipClick, onMenu }: BranchProps) {
  const here = useTab((tab) => tab.path)
  const showHidden = usePreference('showHidden')[0]
  // 지금 폴더로 가는 길은 저절로 펼친다. 사용자가 직접 접거나 펼친 것이 우선이다.
  const [choice, setChoice] = useState<boolean | null>(null)
  const [children, setChildren] = useState<{ name: string; path: string; hidden: boolean }[] | null>(null)
  const current = samePath(here, path)
  const open = choice ?? (follow && !current && here !== '' && contains(path, here))

  useEffect(() => {
    if (!open) return
    let live = true
    api.listDir(path).then((entries) => {
      if (live) setChildren(arrange(entries.filter((entry) => entry.isDir), { sort: { key: 'name', descending: false }, filter: '', showHidden: true }))
    }, () => live && setChildren([]))
    return () => {
      live = false
    }
  }, [open, path])

  const shown = children?.filter((child) => showHidden || !child.hidden)
  return (
    <li role="treeitem" aria-expanded={open} aria-selected={current} data-index={index} onPointerDown={onPointerDown}>
      <div
        className={`branch${current ? ' branch--current' : ''}${faded ? ' branch--faded' : ''}`} style={{ paddingLeft: 6 + depth * 14 }} data-drop={path}
        onContextMenu={(event) => {
          event.preventDefault()
          onMenu?.(event.clientX, event.clientY)
        }}
      >
        <button type="button" className="branch__toggle" tabIndex={-1} aria-label={open ? `${name} 접기` : `${name} 펼치기`} data-open={open} disabled={shown?.length === 0} onClick={() => setChoice(!open)}><FiChevronRight /></button>
        <button
          type="button" className="branch__name" title={faded ? `${path} (찾을 수 없음)` : path}
          onClick={() => !skipClick?.() && navigate(path)} onMouseDown={(event) => event.button === 1 && event.preventDefault()}
          onAuxClick={(event) => event.button === 1 && openInTab(path)}
        ><img src={icon} alt="" draggable={false} /><span>{name}</span></button>
      </div>
      {open && shown && shown.length > 0 && (
        // 하위 폴더를 끄는 것은 즐겨찾기의 순서를 바꾸는 것이 아니다.
        <ul role="group" onPointerDown={(event) => event.stopPropagation()}>
          {shown.map((child) => (
            <Branch key={child.path} name={child.name} path={child.path} icon={iconUrl({ ...child, isDir: true })} depth={depth + 1} follow={follow} />
          ))}
        </ul>
      )}
    </li>
  )
}
