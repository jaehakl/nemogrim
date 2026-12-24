import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react'
import { nameOf, parentOf } from '../lib/paths'
import type { UsageItem, UsageReport, UsageRest } from '../lib/api'
import { formatDate, formatSize } from '../lib/format'
import { navigate } from '../state/explorer'
import { openFolderMenu } from '../state/files'
import { AGES, ageOf, arrangeTiles, percent, type Box } from './tiles'

const GAP = 2
const TITLE = 19
const HEIGHT = 340

interface Tile {
  key: string
  box: Box
  size: number
  newest: number
  name: string
  /** 묶어서 보인 나머지면 없다. */
  item: UsageItem | null
  /** 안의 것을 보여주는 폴더의 테두리 */
  frame: boolean
}

function layout(items: UsageItem[], rest: UsageRest, area: Box, key: string, nested: boolean): Tile[] {
  const parts = [
    ...items.map((item) => ({ item, size: item.size, newest: item.newest, name: item.name })),
    ...(rest.size ? [{ item: null, size: rest.size, newest: rest.newest, name: `그 밖 ${rest.count.toLocaleString()}개` }] : []),
  ].filter(({ size }) => size > 0).sort((a, b) => b.size - a.size)
  return arrangeTiles(parts.map(({ size }) => size), area).flatMap((full, index) => {
    const part = parts[index]!
    const box = { x: full.x, y: full.y, w: full.w - GAP, h: full.h - GAP }
    // 눈에 보이지 않을 만큼 작은 칸은 그리지 않는다. 아래 목록에는 있다.
    if (box.w < 3 || box.h < 3) return []
    const name = `${key}/${part.item?.name ?? '*'}`
    const frame = nested && Boolean(part.item?.children.length) && box.w > 90 && box.h > 64
    const own: Tile = { key: name, box, ...part, frame }
    if (!frame) return [own]
    const inside = { x: box.x + GAP, y: box.y + TITLE, w: box.w - GAP, h: box.h - TITLE }
    return [own, ...layout(part.item!.children, part.item!.rest, inside, name, false)]
  })
}

/** 넓이는 용량, 색은 오래된 정도. 폴더를 누르면 안으로 들어간다. */
export function Treemap({ report, now, onEnter }: { report: UsageReport; now: number; onEnter: (path: string) => void }) {
  const frame = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [hover, setHover] = useState<{ tile: Tile; x: number; y: number } | null>(null)
  const waiting = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width))
    observer.observe(frame.current!)
    return () => {
      observer.disconnect()
      clearTimeout(waiting.current)
    }
  }, [])

  const tiles = width ? layout(report.items, report.rest, { x: 0, y: 0, w: width + GAP, h: HEIGHT + GAP }, '', true) : []
  const point = (event: PointerEvent, tile: Tile) => {
    const { left, top } = frame.current!.getBoundingClientRect()
    setHover({ tile, x: event.clientX - left, y: event.clientY - top })
  }
  const open = (event: MouseEvent, { item }: Tile) => {
    clearTimeout(waiting.current)
    // 두 번 누르는 것일 수 있어 잠깐 기다린다.
    if (item?.isDir && event.detail < 2) waiting.current = setTimeout(() => onEnter(item.path), 220)
  }
  const reveal = ({ item }: Tile) => {
    clearTimeout(waiting.current)
    if (item) navigate(item.isDir ? item.path : parentOf(item.path), item.isDir ? null : item.path)
  }
  return (
    <figure className="usage__map">
      <div ref={frame} className="treemap" role="img" aria-label={`${nameOf(report.path)}의 용량 히트맵. 같은 내용이 아래 목록에 있습니다`} style={{ height: HEIGHT }} onPointerLeave={() => setHover(null)}>
        {tiles.map((tile) => {
          const { key, box, item, frame: title, name, size, newest } = tile
          const age = ageOf(newest, now)
          return (
            <div
              key={key} className={`tile${title ? ' tile--frame' : ''}${item?.isDir ? ' tile--folder' : ''}`} data-name={name}
              style={{ left: box.x, top: box.y, width: box.w, height: box.h, ...(!title && { background: age.color, color: age.ink }) }}
              onPointerMove={(event) => point(event, tile)} onClick={(event) => open(event, tile)} onDoubleClick={() => reveal(tile)}
              onContextMenu={(event) => {
                event.preventDefault()
                if (item) void openFolderMenu(item, event.clientX, event.clientY)
              }}
            >
              {box.w > 46 && box.h > 17 && <span>{name}</span>}
              {(title ? box.w > 150 : box.w > 46 && box.h > 36) && <small>{formatSize(size)}</small>}
            </div>
          )
        })}
        {hover && (
          <div className="treemap__tip" style={{ top: hover.y + 16, ...(hover.x > width / 2 ? { right: width - hover.x + 8 } : { left: hover.x + 12 }) }}>
            <strong>{formatSize(hover.tile.size)} · {percent(hover.tile.size, report.total.size)}</strong>
            <span>{hover.tile.name}</span>
            {hover.tile.newest > 0 && <span className="muted">마지막 수정 {formatDate(hover.tile.newest)}</span>}
          </div>
        )}
      </div>
      <figcaption className="usage__legend">
        <span>마지막 수정</span>
        {AGES.map(({ label, color }) => <span key={label}><i style={{ background: color }} />{label}</span>)}
      </figcaption>
    </figure>
  )
}
