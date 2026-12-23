import { findNext, findPrevious } from '@codemirror/search'
import type { EditorView } from '@codemirror/view'
import { useCallback, useEffect, useRef, useState } from 'react'
import { readPreference, stepSize, usePreference } from '../lib/preferences'
import { attachView, findDoc, revertDoc, saveDoc, trackState } from '../state/documents'
import { setStatus, useViewerCommands } from '../state/preview'
import { createEditor, openSearchPanel, prepare, setWrapping } from './codemirror'
import type { ViewerProps } from './registry'
import { docStatus, useDoc } from './useDoc'
import { useWheelZoom } from './zoom'

export default function TextViewer(props: ViewerProps) {
  const { path, name } = props.file
  const doc = useDoc(props)
  const host = useRef<HTMLDivElement>(null)
  const [editor, setEditor] = useState<EditorView | null>(null)
  const [size] = usePreference('textSize')
  const [wrap] = usePreference('wrap')
  const ready = doc !== undefined
  const locked = doc?.locked ?? null

  useEffect(() => {
    const current = findDoc(path)
    if (!ready || !current) return
    // 전에 고치던 문서면 커서와 실행 취소 기록까지 그대로 이어진다.
    trackState(path, prepare(current.state, locked !== null, readPreference('wrap')))
    const view = createEditor(host.current!, findDoc(path)!.state, name, (state) => trackState(path, state))
    const detach = attachView(path, view)
    setEditor(view)
    return () => {
      detach()
      view.destroy()
    }
  }, [path, name, ready, locked])

  const status = doc ? docStatus(doc) : ''
  useEffect(() => setStatus(status), [status])
  const zoom = useCallback((step: 1 | -1 | 0) => stepSize('textSize', step), [])
  useWheelZoom(host, zoom)
  useEffect(() => { editor?.requestMeasure() }, [editor, size])
  useEffect(() => { if (editor) setWrapping(editor, wrap) }, [editor, wrap])
  useViewerCommands({
    search: () => editor && openSearchPanel(editor), next: () => editor && findNext(editor), previous: () => editor && findPrevious(editor), zoom,
    ...(ready && !locked && { save: () => void saveDoc(path) }),
  })
  return (
    <div className="viewer">
      {doc?.outdated && (
        <div className="notice" role="alert">
          <span>다른 프로그램이 이 파일을 바꿨습니다</span>
          <button type="button" className="btn btn--small" onClick={() => void revertDoc(path)}>내 변경을 버리고 다시 불러오기</button>
        </div>
      )}
      {!doc && <div className="loading"><div className="spinner" /></div>}
      <div ref={host} className="code" style={{ fontSize: size }} />
    </div>
  )
}
