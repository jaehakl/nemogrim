import { useVirtualizer } from '@tanstack/react-virtual'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { SearchBar } from '../components/SearchBar'
import { api, errorText, hwpPageUrl, type HwpRect, type HwpRun } from '../lib/api'
import { setStatus, useViewerCommands } from '../state/preview'
import type { ViewerProps } from './registry'
import { stepZoom, useWheelZoom } from './zoom'

interface Doc { doc: number; pages: [number, number][] }

const GAP = 14
const context = document.createElement('canvas').getContext('2d')!

function textWidth(text: string, size: number): number {
  context.font = `${size}px sans-serif`
  return context.measureText(text).width
}

/** 그림 위에 얹는 투명한 글자. 엔진이 알려 준 폭에 맞춰 늘여 드래그 위치가 그림과 맞는다. */
function TextLayer({ doc, page }: { doc: number; page: number }) {
  const [runs, setRuns] = useState<HwpRun[]>([])
  useEffect(() => {
    let live = true
    api.hwpText(doc, page).then((next) => live && setRuns(next), () => undefined)
    return () => {
      live = false
    }
  }, [doc, page])
  return (
    <div className="hwp-text">
      {runs.map((run, index) => {
        const size = Math.max(run.h, 1)
        const width = textWidth(run.text, size)
        const next = runs[index + 1]
        return (
          <span key={index}>
            <span style={{ left: run.x, top: run.y, fontSize: size, transform: width > 0 && run.w > 0 ? `scaleX(${run.w / width})` : undefined }}>
              {run.text}
            </span>
            {/* 복사할 때 줄이 이어 붙지 않게 한다. */}
            {next && Math.abs(next.y + next.h - run.y - run.h) > size / 2 && <br />}
          </span>
        )
      })}
    </div>
  )
}

export default function HwpViewer({ file, onFail }: ViewerProps) {
  const scroller = useRef<HTMLDivElement>(null)
  const [opened, setOpened] = useState<Doc | null>(null)
  const [width, setWidth] = useState(0)
  /** null이면 창 너비에 맞춘다. */
  const [zoom, setZoom] = useState<number | null>(null)
  const [searching, setSearching] = useState(0)
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<{ matches: HwpRect[][]; truncated: boolean }>({ matches: [], truncated: false })
  const [current, setCurrent] = useState(0)

  useEffect(() => {
    let live = true
    api.hwpOpen(file.path).then((doc) => live && setOpened(doc), (error) => live && onFail(errorText(error)))
    return () => {
      live = false
    }
  }, [file, onFail])

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width))
    observer.observe(scroller.current!)
    return () => observer.disconnect()
  }, [])

  const pages = useMemo(() => opened?.pages ?? [], [opened])
  const widest = Math.max(1, ...pages.map(([w]) => w))
  const fit = Math.min(1.6, Math.max(0.25, (width - 32) / widest))
  const scale = zoom ?? fit

  const virtual = useVirtualizer({
    count: pages.length, getScrollElement: () => scroller.current, overscan: 1, paddingStart: GAP, paddingEnd: GAP, gap: GAP,
    estimateSize: (index) => pages[index]![1] * scale,
  })
  // 배율이 바뀌어도 보던 곳에 머문다.
  const previousScale = useRef(scale)
  useEffect(() => {
    const element = scroller.current!
    const ratio = scale / previousScale.current
    previousScale.current = scale
    const anchor = element.scrollTop
    virtual.measure()
    if (ratio !== 1 && anchor > 0) element.scrollTop = anchor * ratio
  }, [scale, virtual])

  const items = virtual.getVirtualItems()
  const middle = (virtual.scrollOffset ?? 0) + (scroller.current?.clientHeight ?? 0) / 2
  const page = items.findLast((item) => item.start <= middle)?.index ?? 0
  useEffect(() => {
    if (pages.length) setStatus(`${page + 1} / ${pages.length}쪽 · ${Math.round(scale * 100)}%`)
  }, [page, pages.length, scale])

  const changeZoom = useCallback((step: 1 | -1 | 0) => setZoom(step === 0 ? null : stepZoom(previousScale.current, step)), [])
  useWheelZoom(scroller, changeZoom)

  const reveal = useCallback((matches: HwpRect[][], index: number) => {
    const target = matches[index]?.[0]
    if (!target) return
    setCurrent(index)
    const start = virtual.getOffsetForIndex(target.page, 'start')?.[0] ?? 0
    const element = scroller.current!
    element.scrollTo({ top: start + target.y * previousScale.current - element.clientHeight / 3 })
  }, [virtual])

  const doc = opened?.doc
  useEffect(() => {
    if (doc === undefined) return
    let live = true
    const timer = setTimeout(() => {
      const search = query.trim() ? api.hwpSearch(doc, query) : Promise.resolve({ matches: [], truncated: false })
      search.then((next) => {
        if (!live) return
        setFound(next)
        reveal(next.matches, 0)
      }, () => undefined)
    }, 150)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [doc, query, reveal])

  const count = found.matches.length
  const move = (step: number) => count && reveal(found.matches, (current + step + count) % count)
  const close = () => {
    setSearching(0)
    setQuery('')
  }
  useViewerCommands({ search: () => setSearching((n) => n + 1), next: () => move(1), previous: () => move(-1), zoom: changeZoom })

  return (
    <div className="viewer">
      {searching > 0 && (
        <SearchBar
          query={query} onQuery={setQuery} focus={searching} onNext={() => move(1)} onPrevious={() => move(-1)} onClose={close}
          result={!query.trim() ? '' : count ? `${current + 1} / ${count}${found.truncated ? '+' : ''}` : '결과 없음'}
        />
      )}
      <div ref={scroller} className="viewer__scroll" tabIndex={0} aria-label="문서">
        {!opened && <div className="loading"><div className="spinner" /></div>}
        <div className="hwp" style={{ height: virtual.getTotalSize(), minWidth: widest * scale }}>
          {opened && items.map((item) => {
            const [w, h] = pages[item.index]!
            return (
              <div
                key={item.key} className="hwp__page" data-page={item.index + 1}
                style={{ width: w * scale, height: h * scale, transform: `translate(-50%, ${item.start}px)` }}
              >
                <img src={hwpPageUrl(opened.doc, item.index)} alt="" draggable={false} />
                <div className="hwp__overlay" style={{ width: w, height: h, transform: `scale(${scale})` }}>
                  {found.matches.map((rects, index) => rects.filter((rect) => rect.page === item.index).map((rect, part) => (
                    <mark
                      key={`${index}-${part}`} className={index === current ? 'mark mark--current' : 'mark'}
                      style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
                    />
                  )))}
                  <TextLayer doc={opened.doc} page={item.index} />
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
