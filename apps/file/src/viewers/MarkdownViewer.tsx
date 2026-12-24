import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { Menu, type MenuEntry } from '../components/Menu'
import { SearchBar } from '../components/SearchBar'
import { api, fileUrl } from '../lib/api'
import { parentOf } from '../lib/paths'
import { stepSize, usePreference } from '../lib/preferences'
import { findDoc, saveDoc } from '../state/documents'
import { toast, toastError } from '../state/feedback'
import { setStatus, useViewerCommands } from '../state/preview'
import { annotate, commonFormats, formatsAt, type Change, type Span } from './annotate'
import { KINDS, localImage, renderBlocks, type Kind } from './markdown'
import { NoteDialog } from './NoteDialog'
import { applyReadingEdit, stepReadingEdit } from './readingEdits'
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

/** 가장 바깥 블록 하나. 내용이 같으면 다시 그리지 않아 그림이 깜빡이거나 스크롤이 튀지 않는다. */
const Block = memo(function Block({ html, folder }: { html: string; folder: string }) {
  const element = useRef<HTMLDivElement>(null)
  const content = useMemo(() => ({ __html: html }), [html])
  useEffect(() => {
    let live = true
    for (const image of element.current!.querySelectorAll('img')) {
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
  return <div ref={element} dangerouslySetInnerHTML={content} />
})

/** 고른 범위를 글 토막마다의 글자 위치로 바꾼다. 코드 블록에는 글 토막이 없다. */
function toSpans(root: HTMLElement, range: Range): Span[] {
  const spans: Span[] = []
  for (const element of root.querySelectorAll<HTMLElement>('[data-at]')) {
    if (!range.intersectsNode(element)) continue
    const part = document.createRange()
    part.selectNodeContents(element)
    const before = part.cloneRange()
    if (range.compareBoundaryPoints(Range.START_TO_START, part) > 0) part.setStart(range.startContainer, range.startOffset)
    if (range.compareBoundaryPoints(Range.END_TO_END, part) < 0) part.setEnd(range.endContainer, range.endOffset)
    before.setEnd(part.startContainer, part.startOffset)
    const from = before.toString().length
    const to = from + part.toString().length
    if (part.toString().trim()) spans.push({ at: Number(element.dataset.at), from, to })
  }
  return spans
}

/** 화면의 요소에 걸린 서식 */
function formatsOf(source: string, root: HTMLElement, element: Element) {
  const range = document.createRange()
  range.selectNodeContents(element)
  const [span] = toSpans(root, range)
  return span ? formatsAt(source, span.at, span.from) : []
}

const FORMATTED = '[data-at] :is(mark, u, ins, span, strong, b, em, i, s, del)'
const HIGHLIGHTS = [['노랑', ''], ['초록', '#a5d6a7'], ['파랑', '#90caf9'], ['분홍', '#f8a5c2'], ['주황', '#ffbf80']] as const
/** 밝은 화면과 어두운 화면 모두에서 읽히는 색 */
const COLORS = [['빨강', '#e5484d'], ['주황', '#e8710a'], ['초록', '#2f9e44'], ['파랑', '#3b82f6'], ['보라', '#a855f7']] as const
const TOGGLES = [['underline', '밑줄'], ['strong', '굵게'], ['em', '기울임'], ['strike', '취소선']] as const
const NAMES: Record<Kind, string> = { mark: '강조', color: '글자색', underline: '밑줄', strong: '굵게', em: '기울임', strike: '취소선', note: '메모' }
const CLEAR: Change = Object.fromEntries(KINDS.map((kind) => [kind, null]))

const copyText = (text: string) => void navigator.clipboard.writeText(text).catch(toastError)

interface MenuState { x: number; y: number; items: MenuEntry[] }
interface NoteState { text: string; quote: string; save: (text: string) => void }

function Rendered(props: ViewerProps) {
  const doc = useDoc(props)
  // 저장하지 않은 내용도 보여준다.
  const content = doc?.state.doc
  const { path } = props.file
  const body = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const [size] = usePreference('markdownSize')
  const [searching, setSearching] = useState(0)
  const [query, setQuery] = useState('')
  const [current, setCurrent] = useState(0)
  const [ranges, setRanges] = useState<Range[]>([])
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [note, setNote] = useState<NoteState | null>(null)
  /** 찾기로 옮겨 갈 때만 그 자리를 보여준다. */
  const jump = useRef(false)
  const blocks = useMemo(() => (content ? renderBlocks(content.toString()) : null), [content])
  const folder = parentOf(path)

  const status = doc ? docStatus(doc) : ''
  useEffect(() => setStatus(status), [status])

  // 다시 그린 블록에서는 전에 찾은 위치가 사라진다.
  const latestQuery = useRef(query)
  useEffect(() => {
    if (!latestQuery.current.trim() || !body.current) return
    const found = findRanges(body.current, latestQuery.current)
    setRanges(found)
    setCurrent((now) => Math.min(now, Math.max(0, found.length - 1)))
  }, [blocks])

  useEffect(() => {
    const [found, active] = [new Highlight(...ranges), new Highlight()]
    const target = ranges[current]
    if (target) {
      active.add(target)
      active.priority = 1
      if (jump.current) target.startContainer.parentElement?.scrollIntoView({ block: 'center' })
    }
    jump.current = false
    CSS.highlights.set('found', found)
    CSS.highlights.set('found-current', active)
    return () => CSS.highlights.clear()
  }, [ranges, current])

  const change = (next: string) => {
    jump.current = true
    latestQuery.current = next
    setQuery(next)
    setCurrent(0)
    setRanges(next.trim() ? findRanges(body.current!, next) : [])
  }
  const move = (step: number) => {
    if (!ranges.length) return
    jump.current = true
    setCurrent((current + step + ranges.length) % ranges.length)
  }
  const zoom = useCallback((step: 1 | -1 | 0) => stepSize('markdownSize', step), [])
  useWheelZoom(scroller, zoom)
  useViewerCommands({
    search: () => setSearching((n) => n + 1), next: () => move(1), previous: () => move(-1), zoom,
    ...(doc && !doc.locked && { save: () => void saveDoc(path), undo: () => stepReadingEdit(path, 'undo'), redo: () => stepReadingEdit(path, 'redo') }),
  })

  const closeMenu = useCallback(() => {
    setMenu(null)
    // 초점이 목록으로 넘어가면 Ctrl+Z가 파일 작업을 되돌린다.
    scroller.current?.focus({ preventScroll: true })
  }, [])

  const apply = (spans: Span[], wanted: Change) => {
    // 메뉴나 메모 창을 띄운 사이에 문서가 바뀌었으면 위치가 맞지 않는다.
    if (findDoc(path)?.state.doc !== content) return toast('그사이 문서가 바뀌었습니다. 다시 골라 주세요', 'error')
    const source = content!.toString()
    const result = annotate(source, spans, wanted)
    if (!result) return toast('이 부분의 서식은 바꿀 수 없습니다. 편집 화면에서 고쳐 주세요', 'error')
    if (result.missed) toast('일부에는 서식을 넣지 못했습니다')
    if (result.text === source) return
    getSelection()?.removeAllRanges()
    applyReadingEdit(path, result.text)
  }

  const noteEditor = (spans: Span[], text: string, quote: string) => () =>
    setNote({ text, quote, save: (next) => apply(spans, { note: next || null }) })

  /** 고른 글자에 대한 메뉴 */
  const selectionItems = (range: Range, text: string): MenuEntry[] => {
    const copy: MenuEntry = { label: '복사', hint: 'Ctrl+C', run: () => copyText(text) }
    const spans = toSpans(body.current!, range)
    const reason = doc!.locked ?? (spans.length ? null : '코드 블록에는 서식을 넣을 수 없습니다')
    if (reason) return [copy, 'separator', { label: reason, disabled: true, run: () => undefined }]
    const common = commonFormats(content!.toString(), spans)
    const colors = (kind: 'mark' | 'color', list: readonly (readonly [string, string])[]) => list.map(([name, value]) => {
      const active = common[kind] === value
      return { name, color: value || '#ffe066', active, run: () => apply(spans, { [kind]: active ? null : value }) }
    })
    return [
      copy, 'separator',
      { label: '강조', colors: colors('mark', HIGHLIGHTS) }, { label: '글자색', colors: colors('color', COLORS) },
      ...TOGGLES.map(([kind, label]) => {
        const active = typeof common[kind] === 'string'
        return { label, active, run: () => apply(spans, { [kind]: active ? null : '' }) }
      }),
      'separator',
      { label: common.note ? '메모 고치기…' : '메모 추가…', run: noteEditor(spans, common.note ?? '', text) },
      { label: '서식 모두 지우기', run: () => apply(spans, CLEAR) },
    ]
  }

  /** 고른 것 없이 누른 자리에 걸린 서식에 대한 메뉴 */
  const formatItems = (element: Element): MenuEntry[] => formatsOf(content!.toString(), body.current!, element).flatMap(({ kind, value, span }) => [
    kind === 'note' && { label: '메모 고치기…', run: noteEditor([span], value, element.textContent!) },
    { label: `${NAMES[kind]} 지우기`, run: () => apply([span], { [kind]: null }) },
  ])

  const openMenu = (event: MouseEvent) => {
    const selection = getSelection()
    const range = selection?.rangeCount && !selection.isCollapsed ? selection.getRangeAt(0) : null
    const text = range && body.current!.contains(range.commonAncestorContainer) ? selection!.toString() : ''
    const formatted = (event.target as HTMLElement).closest(FORMATTED)
    const link = (event.target as HTMLElement).closest<HTMLElement>('a[data-href]')?.dataset.href
    const items = text.trim() ? selectionItems(range!, text) : [
      ...(formatted && !doc!.locked ? formatItems(formatted) : []),
      ...(link ? [{ label: '링크 주소 복사', run: () => copyText(link) }] : []),
    ]
    if (!items.length) return
    event.preventDefault()
    setMenu({ x: event.clientX, y: event.clientY, items })
  }

  const click = (event: MouseEvent) => {
    const target = event.target as HTMLElement
    const element = target.closest('.note')
    if (!element || doc!.locked || !getSelection()?.isCollapsed) return
    const found = formatsOf(content!.toString(), body.current!, element).find(({ kind }) => kind === 'note')
    if (found) noteEditor([found.span], found.value, element.textContent!)()
  }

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
        {!blocks && <div className="loading"><div className="spinner" /></div>}
        {blocks && (
          <div ref={body} className="markdown" style={{ fontSize: size }} onClick={click} onContextMenu={openMenu}>
            {blocks.map((html, index) => <Block key={index} html={html} folder={folder} />)}
          </div>
        )}
      </div>
      {menu && <Menu {...menu} onClose={closeMenu} />}
      {note && <NoteDialog text={note.text} quote={note.quote} onSave={note.save} onClose={() => setNote(null)} />}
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
