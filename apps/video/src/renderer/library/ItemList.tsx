import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type MouseEvent } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { FiAlertTriangle } from 'react-icons/fi'
import { formatBytes, formatDate, formatDuration } from '@shared/format'
import type { ItemType } from '@shared/types'
import { Thumb } from '../components/Thumb'
import { useStore } from '../lib/store'
import { dialogs } from './dialogs'
import type { ListItem, Sort, SortKey } from './items'

export const ITEM_MIME = 'application/x-nemogrim-items'

interface Column {
  key: SortKey
  label: string
  width: string
  /** 목록 폭이 이보다 좁으면 숨긴다 */
  from?: number
  render: (item: ListItem) => string
}

const duration: Column = { key: 'durationMs', label: '길이', width: '64px', render: (item) => formatDuration(item.durationMs) }
const COLUMNS: Record<ItemType, Column[]> = {
  edit: [
    { key: 'detail', label: '구성', width: '72px', render: (item) => item.detail }, duration,
    { key: 'updatedAt', label: '수정한 날', width: '92px', render: (item) => formatDate(item.updatedAt) },
  ],
  video: [
    { key: 'detail', label: '파일명', width: 'minmax(60px, 1fr)', render: (item) => item.detail }, duration,
    { key: 'sizeBytes', label: '크기', width: '64px', from: 520, render: (item) => formatBytes(item.sizeBytes) },
    { key: 'createdAt', label: '추가한 날', width: '92px', from: 420, render: (item) => formatDate(item.createdAt) },
  ],
  favorite: [
    { key: 'detail', label: '원본', width: 'minmax(60px, 1fr)', render: (item) => item.detail }, duration,
    { key: 'createdAt', label: '등록한 날', width: '92px', from: 420, render: (item) => formatDate(item.createdAt) },
  ],
}

const ROW_HEIGHT = 46
const TILE_WIDTH = 172

interface ListProps {
  items: ListItem[]
  view: 'table' | 'grid'
  type: ItemType
  sort: Sort
  activeId: number | null
  selected: ReadonlySet<number>
  onSort: (key: SortKey) => void
  onClick: (item: ListItem, modifiers: { ctrl: boolean; shift: boolean }) => void
  onContextMenu: (item: ListItem, x: number, y: number) => void
  onRename: (id: number, title: string) => void
}

function Title({ item, onRename }: { item: ListItem; onRename: ListProps['onRename'] }) {
  const renaming = useStore(dialogs, (state) => state.renaming === `${item.type}-${item.id}`)
  if (!renaming) return <span className="item__title" title={item.title}>{item.title}</span>
  const finish = (value: string | null) => {
    if (dialogs.get().renaming !== `${item.type}-${item.id}`) return
    dialogs.set({ renaming: null })
    if (value?.trim() && value.trim() !== item.title) onRename(item.id, value.trim())
  }
  return (
    <input
      className="field item__rename" autoFocus defaultValue={item.title} aria-label="새 제목"
      onFocus={(event) => event.currentTarget.select()}
      onClick={(event) => event.stopPropagation()}
      onBlur={(event) => finish(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Enter') finish(event.currentTarget.value)
        if (event.key === 'Escape') finish(null)
      }}
    />
  )
}

function Status({ item }: { item: ListItem }) {
  if (item.status === 'ready') return null
  if (item.status === 'pending') return <span className="badge">분석 중</span>
  return <span className="badge badge--danger" title={item.error ?? '파일을 찾을 수 없습니다'}><FiAlertTriangle /> {item.status === 'missing' ? '파일 없음' : '열 수 없음'}</span>
}

export function ItemList(props: ListProps) {
  const { items, view, type, sort, activeId, selected, onSort, onClick, onContextMenu, onRename } = props
  const scroller = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)

  useLayoutEffect(() => {
    const element = scroller.current!
    setWidth(element.clientWidth)
    const observer = new ResizeObserver(() => setWidth(element.clientWidth))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const columns = view === 'grid' ? Math.max(1, Math.floor((width - 12) / TILE_WIDTH)) : 1
  const tileHeight = Math.round(((width - 12) / columns - 10) * 0.5625) + 66
  const rowHeight = view === 'grid' ? tileHeight : ROW_HEIGHT
  // eslint-disable-next-line react-hooks/incompatible-library -- 가상 스크롤 훅은 메모이제이션하지 않는다
  const virtualizer = useVirtualizer({
    count: Math.ceil(items.length / columns),
    getScrollElement: () => scroller.current,
    estimateSize: () => rowHeight,
    overscan: 4,
    scrollPaddingStart: view === 'table' ? 28 : 0,
  })
  useEffect(() => virtualizer.measure(), [virtualizer, rowHeight])

  const activeIndex = items.findIndex((item) => item.id === activeId)
  useEffect(() => {
    if (activeIndex >= 0) virtualizer.scrollToIndex(Math.floor(activeIndex / columns))
    // 재생 항목이 바뀔 때만 따라간다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId])

  const interactions = (item: ListItem) => ({
    role: 'option',
    'aria-selected': selected.has(item.id),
    'aria-current': item.id === activeId || undefined,
    draggable: item.status !== 'pending',
    onClick: (event: MouseEvent) => onClick(item, { ctrl: event.ctrlKey || event.metaKey, shift: event.shiftKey }),
    onContextMenu: (event: MouseEvent) => {
      event.preventDefault()
      onContextMenu(item, event.clientX, event.clientY)
    },
    onDragStart: (event: DragEvent) => {
      const ids = selected.has(item.id) ? items.filter((entry) => selected.has(entry.id)).map((entry) => entry.id) : [item.id]
      event.dataTransfer.effectAllowed = 'copy'
      event.dataTransfer.setData(ITEM_MIME, JSON.stringify({ type, ids }))
    },
  })

  const fields = COLUMNS[type].filter((column) => width >= (column.from ?? 0))
  const template = `52px minmax(90px, 1.6fr) ${fields.map((column) => column.width).join(' ')}`
  const header = (key: SortKey, label: string) => (
    <button key={key} type="button" onClick={() => onSort(key)} aria-label={`${label}(으)로 정렬`}>
      {label}{sort.key === key && (sort.descending ? ' ↓' : ' ↑')}
    </button>
  )

  return (
    <div className={`items items--${view}`} ref={scroller}>
      {view === 'table' && (
        <div className="items__head" style={{ gridTemplateColumns: template }}>
          <span />{header('title', '제목')}{fields.map((column) => header(column.key, column.label))}
        </div>
      )}
      <div className="items__body" role="listbox" aria-multiselectable="true" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((row) => {
          const style = { transform: `translateY(${row.start}px)`, height: row.size }
          if (view === 'table') {
            const item = items[row.index]
            return (
              <div key={item.id} className="item item--row" {...interactions(item)} style={{ ...style, gridTemplateColumns: template }}>
                <Thumb source={item.thumb} width={160} />
                <span className="item__name"><Title item={item} onRename={onRename} />
                  <span className="item__tags"><Status item={item} />{item.tags.map((tag) => <small key={tag}>#{tag}</small>)}</span>
                </span>
                {fields.map((column) => <span key={column.key} className="item__cell" title={column.render(item)}>{column.render(item)}</span>)}
              </div>
            )
          }
          return (
            <div key={row.key} className="tiles" role="presentation" style={{ ...style, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
              {items.slice(row.index * columns, (row.index + 1) * columns).map((item) => (
                <div key={item.id} className="item item--tile" {...interactions(item)}>
                  <div className="item__cover"><Thumb source={item.thumb} width={320} /><span className="item__duration">{formatDuration(item.durationMs)}</span></div>
                  <Title item={item} onRename={onRename} />
                  <span className="item__detail" title={item.detail}>{item.detail}</span>
                  <span className="item__tags"><Status item={item} />{item.tags.map((tag) => <small key={tag}>#{tag}</small>)}</span>
                </div>
              ))}
            </div>
          )
        })}
      </div>
    </div>
  )
}
