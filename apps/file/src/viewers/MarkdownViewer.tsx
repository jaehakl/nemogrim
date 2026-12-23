import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { SearchBar } from '../components/SearchBar'
import { api, fileUrl } from '../lib/api'
import { parentOf } from '../lib/paths'
import { stepSize, usePreference } from '../lib/preferences'
import { saveDoc } from '../state/documents'
import { setStatus, useViewerCommands } from '../state/preview'
import { localImage, renderMarkdown } from './markdown'
import type { ViewerProps } from './registry'
import TextViewer from './TextViewer'
import { docStatus, useDoc } from './useDoc'
import { useWheelZoom } from './zoom'

function findRanges(root: Node, query: string): Range[] {
  const needle = query.toLowerCase()
  const ranges: Range[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  while (needle && walker.nextNode() && ranges.length < 1000) {
    const node = walker.currentNode
    const text = node.textContent!.toLowerCase()
    for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) {
      const range = document.createRange()
      range.setStart(node, at)
      range.setEnd(node, at + needle.length)
      ranges.push(range)
    }
  }
  return ranges
}

function Rendered(props: ViewerProps) {
  const doc = useDoc(props)
  // 저장하지 않은 내용도 보여준다.
  const content = doc?.state.doc
  const body = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const [size] = usePreference('markdownSize')
  const [searching, setSearching] = useState(0)
  const [query, setQuery] = useState('')
  const [current, setCurrent] = useState(0)
  const [ranges, setRanges] = useState<Range[]>([])
  const html = useMemo(() => (content ? { __html: renderMarkdown(content.toString()) } : null), [content])
  const folder = parentOf(props.file.path)

  const status = doc ? docStatus(doc) : ''
  useEffect(() => setStatus(status), [status])

  useEffect(() => {
    if (!content) return
    let live = true
    for (const image of body.current!.querySelectorAll('img')) {
      const path = localImage(image.getAttribute('src') ?? '', folder)
      image.removeAttribute('src')
      if (path) {
        api.describe(path).then((file) => {
          if (live && file.kind !== 'folder') image.src = fileUrl(file)
        }, () => undefined)
      }
    }
    return () => {
      live = false
    }
  }, [content, folder])

  useEffect(() => {
    const [found, active] = [new Highlight(...ranges), new Highlight()]
    const target = ranges[current]
    if (target) {
      active.add(target)
      active.priority = 1
      target.startContainer.parentElement?.scrollIntoView({ block: 'center' })
    }
    CSS.highlights.set('found', found)
    CSS.highlights.set('found-current', active)
    return () => CSS.highlights.clear()
  }, [ranges, current])

  const change = (next: string) => {
    setQuery(next)
    setCurrent(0)
    setRanges(next.trim() ? findRanges(body.current!, next) : [])
  }
  const move = (step: number) => ranges.length && setCurrent((current + step + ranges.length) % ranges.length)
  const zoom = useCallback((step: 1 | -1 | 0) => stepSize('markdownSize', step), [])
  useWheelZoom(scroller, zoom)
  useViewerCommands({ search: () => setSearching((n) => n + 1), next: () => move(1), previous: () => move(-1), zoom, ...(doc && !doc.locked && { save: () => void saveDoc(props.file.path) }) })

  return (
    <>
      {searching > 0 && (
        <SearchBar
          query={query} onQuery={change} focus={searching} onNext={() => move(1)} onPrevious={() => move(-1)}
          onClose={() => {
            setSearching(0)
            change('')
          }}
          result={!query.trim() ? '' : ranges.length ? `${current + 1} / ${ranges.length}` : '결과 없음'}
        />
      )}
      <div ref={scroller} className="viewer__scroll" tabIndex={0} aria-label="문서">
        {!html && <div className="loading"><div className="spinner" /></div>}
        {html && (
          // 링크를 눌러도 앱 화면이 바뀌지 않게 한다.
          <div ref={body} className="markdown" style={{ fontSize: size }} dangerouslySetInnerHTML={html}
            onClick={(event) => (event.target as HTMLElement).closest('a') && event.preventDefault()} />
        )}
      </div>
    </>
  )
}

export default function MarkdownViewer(props: ViewerProps) {
  const [source, setSource] = usePreference('markdownSource')
  return (
    <div className="viewer">
      <div className="viewer__tabs tabs" role="tablist">
        <button type="button" role="tab" aria-selected={!source} onClick={() => setSource(false)}>보기</button>
        <button type="button" role="tab" aria-selected={source} onClick={() => setSource(true)}>편집</button>
      </div>
      {source ? <TextViewer {...props} /> : <Rendered {...props} />}
    </div>
  )
}
