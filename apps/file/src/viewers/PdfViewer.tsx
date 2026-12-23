import * as pdfjs from 'pdfjs-dist'
import PdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?worker'
import { EventBus, PDFFindController, PDFLinkService, PDFViewer } from 'pdfjs-dist/web/pdf_viewer.mjs'
// 이 CSS는 .sidebar 같은 흔한 클래스 이름에도 규칙을 둔다. 앱에서 같은 이름을 쓰지 않는다.
import 'pdfjs-dist/web/pdf_viewer.css'
import { useCallback, useEffect, useRef, useState } from 'react'
import { SearchBar } from '../components/SearchBar'
import { errorText, fileUrl } from '../lib/api'
import { setStatus, useViewerCommands } from '../state/preview'
import type { ViewerProps } from './registry'
import { stepZoom, useWheelZoom } from './zoom'

function applyZoom(view: PDFViewer, step: 1 | -1 | 0): void {
  if (!view.pagesCount) return
  if (step === 0) view.currentScaleValue = 'page-width'
  else view.currentScale = stepZoom(view.currentScale, step)
}

export default function PdfView({ file, onFail }: ViewerProps) {
  const container = useRef<HTMLDivElement>(null)
  const viewer = useRef<{ view: PDFViewer; bus: EventBus } | null>(null)
  const [ready, setReady] = useState(false)
  const [searching, setSearching] = useState(0)
  const [query, setQuery] = useState('')
  const [result, setResult] = useState('')

  useEffect(() => {
    let live = true
    const bus = new EventBus()
    const linkService = new PDFLinkService({ eventBus: bus })
    const findController = new PDFFindController({ eventBus: bus, linkService })
    const view = new PDFViewer({ container: container.current!, eventBus: bus, linkService, findController, annotationMode: pdfjs.AnnotationMode.ENABLE })
    linkService.setViewer(view)
    viewer.current = { view, bus }

    const report = () => live && setStatus(`${view.currentPageNumber} / ${view.pagesCount}쪽 · ${Math.round(view.currentScale * 100)}%`)
    bus.on('pagesinit', () => {
      view.currentScaleValue = 'page-width'
      if (view.currentScale > 1.6) view.currentScale = 1.6
      setReady(true)
    })
    for (const name of ['pagechanging', 'scalechanging', 'pagesinit']) bus.on(name, report)
    const matches = ({ matchesCount: { current, total } }: { matchesCount: { current: number; total: number } }) =>
      live && setResult(total ? `${current} / ${total}` : '')
    bus.on('updatefindmatchescount', matches)
    bus.on('updatefindcontrolstate', (event: { state: number; matchesCount: { current: number; total: number } }) => {
      if (event.state === 1) setResult('결과 없음')
      else matches(event)
    })

    const worker = new pdfjs.PDFWorker({ port: new PdfWorker() as never })
    const task = pdfjs.getDocument({
      url: fileUrl(file), worker, disableAutoFetch: true, rangeChunkSize: 1024 * 1024,
      cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdfjs/standard_fonts/', wasmUrl: '/pdfjs/wasm/', iccUrl: '/pdfjs/iccs/',
    })
    task.promise.then((document) => {
      if (!live) return
      view.setDocument(document)
      linkService.setDocument(document)
    }, (error: Error) => {
      if (live) onFail(error.name === 'PasswordException' ? '암호로 보호된 PDF입니다' : errorText(error))
    })
    return () => {
      live = false
      viewer.current = null
      view.setDocument(null as never)
      void task.destroy().finally(() => worker.destroy())
    }
  }, [file, onFail])

  const zoom = useCallback((step: 1 | -1 | 0) => {
    if (viewer.current) applyZoom(viewer.current.view, step)
  }, [])
  useWheelZoom(container, zoom)

  const find = useCallback((text: string, type: '' | 'again', findPrevious = false) => {
    viewer.current?.bus.dispatch('find', { source: null, type, query: text, caseSensitive: false, entireWord: false, highlightAll: true, findPrevious, matchDiacritics: false })
  }, [])
  const change = (text: string) => {
    setQuery(text)
    setResult('')
    find(text, '')
  }
  const close = () => {
    setSearching(0)
    change('')
  }
  const next = () => query && find(query, 'again')
  const previous = () => query && find(query, 'again', true)
  useViewerCommands({ search: () => setSearching((n) => n + 1), next, previous, zoom })

  return (
    <div className="viewer">
      {searching > 0 && (
        <SearchBar query={query} onQuery={change} focus={searching} onNext={next} onPrevious={previous} onClose={close} result={result} />
      )}
      <div className="viewer__body">
        {!ready && <div className="loading"><div className="spinner" /></div>}
        <div ref={container} className="pdf" tabIndex={0} aria-label="문서"><div className="pdfViewer" /></div>
      </div>
    </div>
  )
}
