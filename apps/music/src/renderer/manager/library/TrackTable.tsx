import { useEffect, useLayoutEffect, useRef, useState, type DragEvent } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { formatDate, formatDuration, formatPercent, formatSpan } from '@shared/format'
import { lastPlayedAt, skipRate } from '@shared/rules'
import type { Sort, SortKey } from '@shared/types'
import { TRACK_MIME, type DraggedTracks } from '../state'
import type { Row } from './rows'

interface Column {
  key: SortKey
  label: string
  width: string
  /** 표의 폭이 이보다 좁으면 숨긴다 */
  from: number
  number?: boolean
  render: (row: Row) => string
}

const COLUMNS: Column[] = [
  { key: 'artist', label: '가수', width: 'minmax(80px, 0.7fr)', from: 0, render: ({ track }) => track.artists.join(', ') || '—' },
  { key: 'album', label: '앨범', width: 'minmax(80px, 0.7fr)', from: 760, render: ({ track }) => track.album ?? '—' },
  { key: 'durationMs', label: '길이', width: '52px', from: 0, number: true, render: ({ track }) => formatDuration(track.durationMs) },
  { key: 'plays', label: '재생', width: '56px', from: 0, number: true, render: ({ track }) => (track.playedAt.length ? `${track.playedAt.length}회` : '—') },
  { key: 'lastPlayedAt', label: '마지막 재생', width: '96px', from: 560, number: true, render: ({ track }) => formatDate(lastPlayedAt(track)) },
  { key: 'listenedMs', label: '들은 시간', width: '92px', from: 860, number: true, render: ({ track }) => (track.listenedMs ? formatSpan(track.listenedMs) : '—') },
  { key: 'skipRate', label: '건너뜀', width: '60px', from: 860, number: true, render: ({ track }) => formatPercent(skipRate(track)) },
]
const ROW_HEIGHT = 25
const HEAD_HEIGHT = 24

export interface TableProps {
  rows: Row[]
  sort: Sort
  hasPosition: boolean
  selected: ReadonlySet<string>
  activeKey: string | null
  empty: string
  /** 끌어서 순서를 바꿀 수 있을 때만 있다. before가 null이면 맨 뒤 */
  onReorder: ((keys: string[], before: string | null) => void) | null
  dragData: (keys: string[]) => DraggedTracks
  onSort: (key: SortKey) => void
  onSelect: (keys: ReadonlySet<string>) => void
  onOpen: (row: Row) => void
  onContextMenu: (x: number, y: number) => void
}

export function TrackTable(props: TableProps) {
  const { rows, sort, hasPosition, selected, activeKey, onReorder, onSelect, onOpen } = props
  const scroller = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [anchor, setAnchor] = useState<string | null>(null)
  const [cursor, setCursor] = useState<string | null>(null)
  const [dropAt, setDropAt] = useState<number | null>(null)

  useLayoutEffect(() => {
    const element = scroller.current!
    const observer = new ResizeObserver(() => setWidth(element.clientWidth))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // eslint-disable-next-line react-hooks/incompatible-library -- 가상 스크롤 훅은 메모이제이션하지 않는다
  const virtualizer = useVirtualizer({
    count: rows.length, getScrollElement: () => scroller.current, estimateSize: () => ROW_HEIGHT, overscan: 8, scrollPaddingStart: HEAD_HEIGHT,
  })
  const activeIndex = rows.findIndex((row) => row.key === activeKey)
  useEffect(() => {
    if (activeIndex >= 0) virtualizer.scrollToIndex(activeIndex)
    // 재생 곡이 바뀔 때만 따라간다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey])

  const columns = COLUMNS.filter((column) => width >= column.from)
  const template = `44px minmax(120px, 1fr) ${columns.map((column) => column.width).join(' ')}`
  const range = (from: number, to: number) => new Set(rows.slice(Math.min(from, to), Math.max(from, to) + 1).map((row) => row.key))

  function click(row: Row, index: number, modifiers: { ctrl: boolean; shift: boolean }) {
    const start = rows.findIndex((item) => item.key === anchor)
    setCursor(row.key)
    if (modifiers.shift && start >= 0) return onSelect(modifiers.ctrl ? new Set([...selected, ...range(start, index)]) : range(start, index))
    setAnchor(row.key)
    if (!modifiers.ctrl) return onSelect(new Set([row.key]))
    const next = new Set(selected)
    if (!next.delete(row.key)) next.add(row.key)
    onSelect(next)
  }

  function step(target: number, shift: boolean) {
    const index = Math.max(0, Math.min(rows.length - 1, target))
    const row = rows[index]
    if (!row) return
    click(row, index, { ctrl: false, shift })
    virtualizer.scrollToIndex(index)
  }

  function dropIndex(event: DragEvent): number {
    const top = scroller.current!.getBoundingClientRect().top + HEAD_HEIGHT
    return Math.max(0, Math.min(rows.length, Math.round((event.clientY - top + scroller.current!.scrollTop) / ROW_HEIGHT)))
  }
  const accepts = (event: DragEvent) => onReorder !== null && event.dataTransfer.types.includes(TRACK_MIME)

  const header = (key: SortKey, label: string, number?: boolean) => (
    <button
      key={key} type="button" className={number ? 'is-number' : ''} aria-label={`${label}(으)로 정렬`} onClick={() => props.onSort(key)}
      aria-pressed={sort.key === key}
    >{label}{sort.key === key && (sort.descending ? ' ▾' : ' ▴')}</button>
  )

  return (
    <div
      className="screen table" ref={scroller} tabIndex={0} role="grid" aria-label="곡 목록" aria-rowcount={rows.length}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return
        const index = rows.findIndex((row) => row.key === cursor)
        const page = Math.max(1, Math.floor(scroller.current!.clientHeight / ROW_HEIGHT) - 2)
        const target = { ArrowUp: index - 1, ArrowDown: index + 1, PageUp: index - page, PageDown: index + page, Home: 0, End: rows.length - 1 }[event.key]
        if (target !== undefined) {
          event.preventDefault()
          step(target, event.shiftKey)
        } else if (event.key === 'Enter' && rows[index]) onOpen(rows[index])
      }}
      onDragOver={(event) => {
        if (!accepts(event)) return
        event.preventDefault()
        setDropAt(dropIndex(event))
      }}
      onDragLeave={() => setDropAt(null)}
      onDrop={(event) => {
        setDropAt(null)
        if (!accepts(event)) return
        event.preventDefault()
        const dragged = JSON.parse(event.dataTransfer.getData(TRACK_MIME)) as DraggedTracks
        const keys = dragged.queueKeys?.map(String) ?? dragged.from?.setIds ?? []
        if (keys.length && keys.every((key) => rows.some((row) => row.key === key))) onReorder!(keys, rows[dropIndex(event)]?.key ?? null)
      }}
    >
      <div className="table__head" style={{ gridTemplateColumns: template }}>
        {hasPosition ? header('position', '#', true) : <span />}
        {header('title', '제목')}
        {columns.map((column) => header(column.key, column.label, column.number))}
      </div>
      {!rows.length && <p className="table__empty">{props.empty}</p>}
      <div className="table__body" style={{ height: virtualizer.getTotalSize() }}>
        {dropAt !== null && <span className="table__drop" style={{ top: dropAt * ROW_HEIGHT }} />}
        {virtualizer.getVirtualItems().map((item) => {
          const row = rows[item.index]
          const { track } = row
          return (
            <div
              key={row.key} role="row" aria-selected={selected.has(row.key)} aria-current={row.key === activeKey || undefined} draggable
              className={`row${track.available ? '' : ' row--missing'}`}
              style={{ transform: `translateY(${item.start}px)`, gridTemplateColumns: template }}
              onClick={(event) => click(row, item.index, { ctrl: event.ctrlKey, shift: event.shiftKey })}
              onDoubleClick={() => onOpen(row)}
              onContextMenu={(event) => {
                event.preventDefault()
                if (!selected.has(row.key)) click(row, item.index, { ctrl: false, shift: false })
                props.onContextMenu(event.clientX, event.clientY)
              }}
              onDragStart={(event) => {
                const keys = selected.has(row.key) ? rows.filter((entry) => selected.has(entry.key)).map((entry) => entry.key) : [row.key]
                if (!selected.has(row.key)) click(row, item.index, { ctrl: false, shift: false })
                event.dataTransfer.effectAllowed = 'copyMove'
                event.dataTransfer.setData(TRACK_MIME, JSON.stringify(props.dragData(keys)))
              }}
            >
              <span role="gridcell" className="is-number">{hasPosition ? `${row.position}.` : ''}</span>
              <span role="gridcell" className="row__title" title={track.available ? track.title : `${track.title} (재생할 수 없음)`}>
                <span>{track.title}</span>{row.suggested && <small className="row__mark">추천</small>}{track.tags.map((tag) => <small key={tag}>#{tag}</small>)}
              </span>
              {columns.map((column) => <span key={column.key} role="gridcell" className={column.number ? 'is-number' : ''} title={column.number ? undefined : column.render(row)}>{column.render(row)}</span>)}
            </div>
          )
        })}
      </div>
    </div>
  )
}
