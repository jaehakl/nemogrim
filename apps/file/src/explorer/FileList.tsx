import { useVirtualizer } from '@tanstack/react-virtual'
import { useEffect, useRef, useState } from 'react'
import { FiPieChart } from 'react-icons/fi'
import { Menu } from '../components/Menu'
import { RenameField } from '../components/RenameField'
import { iconUrl } from '../lib/api'
import { formatDate, formatSize } from '../lib/format'
import { usePreference } from '../lib/preferences'
import { useStore } from '../lib/store'
import { documents } from '../state/documents'
import { watchDrag } from '../state/drag'
import { openEntry, refresh, select, selectedEntries, selectTo, sortBy, toggleHidden, toggleSelect, visibleEntries } from '../state/explorer'
import { analyze, createItem, files, finishRename, folderItems, openInTab, openMenu, pasteFiles, undoFiles } from '../state/files'
import { sizeOf, usage } from '../state/usage'
import { findTab, patchTab, useTab } from '../state/workspace'
import { typeOf, type SortKey } from './sort'

const ROW = 30
/** 목록이 꽉 차도 폴더 메뉴를 띄울 빈 곳을 남긴다. */
const BLANK = 36
const COLUMNS: { key: SortKey; label: string }[] = [
  { key: 'name', label: '이름' }, { key: 'modified', label: '수정한 날짜' }, { key: 'type', label: '유형' }, { key: 'size', label: '크기' },
]

export function FileList() {
  const tab = useTab((current) => current)
  const showHidden = usePreference('showHidden')[0]
  const { renaming, cut } = useStore(files, (state) => state)
  const docs = useStore(documents, (state) => state.docs)
  const { sizes, job } = useStore(usage, (state) => state)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const entries = visibleEntries(tab, showHidden)
  const scroller = useRef<HTMLDivElement>(null)
  const virtual = useVirtualizer({ count: entries.length, getScrollElement: () => scroller.current, estimateSize: () => ROW, overscan: 12, paddingEnd: tab.path ? BLANK : 0 })
  const index = entries.findIndex((entry) => entry.path === tab.cursor)
  const chosen = selectedEntries(tab)

  useEffect(() => {
    if (index >= 0) virtual.scrollToIndex(index)
  }, [index, tab.path, virtual])
  // 탭마다 보던 위치로 돌아간다.
  useEffect(() => {
    const element = scroller.current!
    element.scrollTop = findTab(tab.id)?.scroll ?? 0
    return () => patchTab(tab.id, { scroll: element.scrollTop })
  }, [tab.id])
  // 폴더를 옮기면 바로 방향키를 쓸 수 있게 한다. 터미널이나 편집기에서 치고 있었다면 그대로 둔다.
  useEffect(() => {
    if (index < 0 && !tab.scroll) scroller.current!.scrollTop = 0
    if (!document.activeElement?.closest('.terminal, .preview')) scroller.current?.focus({ preventScroll: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.path, tab.id])

  const known = (path: string) => {
    const total = sizeOf(path, sizes)
    return total === undefined ? '' : formatSize(total)
  }
  const size = chosen.reduce((sum, entry) => sum + entry.size, 0)
  return (
    <section className="files" aria-label="파일">
      <div className="files__head" role="row">
        {COLUMNS.map(({ key, label }) => (
          <button key={key} type="button" role="columnheader" aria-sort={tab.sort.key === key ? (tab.sort.descending ? 'descending' : 'ascending') : 'none'} onClick={() => sortBy(key)}>
            {label}{tab.sort.key === key && <small>{tab.sort.descending ? ' ▼' : ' ▲'}</small>}
          </button>
        ))}
      </div>
      <div ref={scroller} className="files__scroll" role="listbox" tabIndex={0} aria-label="파일 목록" aria-multiselectable aria-activedescendant={index >= 0 ? `file-${index}` : undefined}
        data-drop={tab.path || undefined}
        onPointerDown={(event) => !(event.target as HTMLElement).closest('[role=option]') && event.clientX < event.currentTarget.getBoundingClientRect().left + event.currentTarget.clientWidth && select(null)}
        onContextMenu={(event) => {
          event.preventDefault()
          if (!(event.target as HTMLElement).closest('[role=option]') && tab.path) setMenu({ x: event.clientX, y: event.clientY })
        }}>
        {tab.error && <div className="empty"><strong>폴더를 열 수 없습니다</strong><p>{tab.error}</p><button type="button" className="btn" onClick={() => void refresh()}>다시 시도</button></div>}
        {!tab.error && !tab.loading && !entries.length && <div className="empty"><p>{tab.filter ? '이름이 맞는 항목이 없습니다' : '비어 있는 폴더입니다'}</p></div>}
        <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
          {virtual.getVirtualItems().map((item) => {
            const entry = entries[item.index]!
            const selected = tab.selection.has(entry.path)
            const state = `${selected ? ' file--selected' : ''}${item.index === index ? ' file--cursor' : ''}${entry.hidden || cut.has(entry.path) ? ' file--hidden' : ''}`
            return (
              <div
                key={entry.path} id={`file-${item.index}`} role="option" aria-selected={selected} title={entry.name}
                data-drop={entry.isDir ? entry.path : undefined}
                className={`file${state}`} style={{ transform: `translateY(${item.start}px)` }}
                onPointerDown={(event) => {
                  // 가운데 버튼은 새 탭으로 여는 것이라 선택을 바꾸지 않는다.
                  if (event.button === 1) return event.preventDefault()
                  if (event.shiftKey) selectTo(entry.path)
                  else if (event.ctrlKey) toggleSelect(entry.path)
                  // 여러 개를 고른 채로 끌 수 있도록, 고른 것을 다시 누르면 뗄 때 하나만 고른다.
                  else if (!selected) select(entry.path)
                  watchDrag(event, () => selectedEntries().map((each) => each.path))
                }}
                onClick={(event) => !event.shiftKey && !event.ctrlKey && select(entry.path)}
                onMouseDown={(event) => event.button === 1 && event.preventDefault()}
                onAuxClick={(event) => event.button === 1 && entry.isDir && openInTab(entry.path)}
                onContextMenu={(event) => {
                  event.preventDefault()
                  void openMenu(event.clientX, event.clientY)
                }}
                onDoubleClick={() => void openEntry(entry)}
              >
                <span className="file__name">
                  <img src={iconUrl(entry)} alt="" loading="lazy" draggable={false} />
                  {renaming === entry.path ? (
                    <RenameField
                      name={entry.name} isDir={entry.isDir} className="file__rename"
                      onFinish={(name) => {
                        void finishRename(entry.path, name)
                        scroller.current?.focus({ preventScroll: true })
                      }}
                    />
                  ) : <span>{entry.name}</span>}
                  {docs.get(entry.path.toLowerCase())?.dirty && <i className="unsaved" title="저장하지 않음" aria-label="저장하지 않음" />}
                </span>
                <span>{formatDate(entry.modified)}</span>
                <span>{tab.path ? typeOf(entry) : ''}</span>
                <span className="file__size">{entry.isDir ? known(entry.path) : formatSize(entry.size)}</span>
              </div>
            )
          })}
        </div>
      </div>
      <footer
        className="files__foot muted"
        onContextMenu={(event) => {
          event.preventDefault()
          if (tab.path) setMenu({ x: event.clientX, y: event.clientY })
        }}
      >
        <span>
        {tab.loading ? '읽는 중…' : `${entries.length.toLocaleString()}개 항목`}
        {chosen.length > 1 && ` · ${chosen.length.toLocaleString()}개 선택${size ? ` (${formatSize(size)})` : ''}`}
        </span>
        {tab.path && !tab.error && (
          <button type="button" title="이 폴더의 용량을 분석합니다" onClick={() => analyze(tab.path)}>
            <FiPieChart />{job?.path === tab.path ? `${formatSize(job.size)}…` : known(tab.path) || '용량 분석'}
          </button>
        )}
      </footer>
      {menu && (
        <Menu
          x={menu.x} y={menu.y} onClose={() => setMenu(null)}
          items={[
            { label: '새 폴더', hint: 'Ctrl+Shift+N', run: () => void createItem('newFolder') },
            { label: '새 텍스트 파일', run: () => void createItem('newFile') },
            'separator',
            { label: '붙여넣기', hint: 'Ctrl+V', run: () => void pasteFiles() },
            { label: '실행 취소', hint: 'Ctrl+Z', run: () => void undoFiles() },
            'separator',
            ...folderItems(tab.path, menu.x, menu.y),
            'separator',
            { label: showHidden ? '숨긴 항목 감추기' : '숨긴 항목 표시', run: toggleHidden },
            { label: '새로 고침', hint: 'F5', run: () => void refresh() },
          ]}
        />
      )}
    </section>
  )
}
