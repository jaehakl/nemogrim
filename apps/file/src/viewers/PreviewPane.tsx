import { Component, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react'
import { FiDownloadCloud, FiExternalLink, FiSave, FiSearch, FiShield, FiZoomIn, FiZoomOut } from 'react-icons/fi'
import { api, errorText, iconUrl, type FileInfo } from '../lib/api'
import { formatDate, formatSize } from '../lib/format'
import { useStore } from '../lib/store'
import { documents } from '../state/documents'
import { openEntry, selectedEntries } from '../state/explorer'
import { preview } from '../state/preview'
import { FolderView } from '../usage/FolderView'
import { useTab } from '../state/workspace'
import { candidates } from './registry'

/** 뷰어 하나가 잘못되어도 탐색기는 계속 쓸 수 있어야 한다. */
class Boundary extends Component<{ onFail: (reason: string) => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError = () => ({ failed: true })
  componentDidCatch(error: unknown) {
    this.props.onFail(errorText(error))
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

function Card({ file, message, children }: { file: FileInfo; message: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <img className="empty__icon" src={iconUrl({ name: file.name, path: file.path, isDir: false })} alt="" />
      <strong>{file.name}</strong>
      <p>{message}</p>
      <p>{formatSize(file.size)} · {formatDate(file.modified)}</p>
      <div className="button-row">{children}</div>
    </div>
  )
}

const OPEN_LABEL: Record<string, string> = { hwp: '한글로 열기', hwpx: '한글로 열기' }

function Viewer({ file, onDownload }: { file: FileInfo; onDownload: () => void }) {
  const [attempt, setAttempt] = useState(0)
  const [reason, setReason] = useState<string | null>(null)
  const [trusted, setTrusted] = useState(false)
  const viewer = candidates(file)[attempt]
  const onFail = useCallback((next: string) => {
    // 처음 실패한 이유가 파일의 실제 문제에 가깝다.
    setReason((first) => first ?? next)
    setAttempt((now) => now + 1)
  }, [])
  const open = <button type="button" className="btn" onClick={() => void openEntry({ path: file.path, isDir: false })}><FiExternalLink />{OPEN_LABEL[file.ext] ?? '열기'}</button>

  if (file.kind === 'folder') return <FolderView path={file.path} auto />
  if (file.kind === 'empty' && !viewer) return <Card file={file} message="내용이 없는 파일입니다">{open}</Card>
  if (file.kind === 'cloud') {
    return (
      <Card file={file} message="클라우드에만 있는 파일입니다. 미리보려면 내려받아야 합니다">
        <button type="button" className="btn btn--primary" onClick={onDownload}><FiDownloadCloud />내려받아 미리보기</button>
      </Card>
    )
  }
  if (!viewer) return <Card file={file} message={reason ?? '미리보기를 지원하지 않는 형식입니다'}>{open}</Card>
  if (viewer.id === 'native' && file.internet && !trusted) {
    return (
      <Card file={file} message="인터넷에서 받은 파일입니다. 믿을 수 있는 파일일 때만 미리보세요">
        <button type="button" className="btn btn--primary" onClick={() => setTrusted(true)}><FiShield />미리보기</button>
      </Card>
    )
  }
  const View = viewer.component
  return (
    <Boundary key={viewer.id} onFail={onFail}>
      <Suspense fallback={<div className="loading"><div className="spinner" /></div>}><View file={file} onFail={onFail} /></Suspense>
    </Boundary>
  )
}

/** 여러 개를 골랐을 때 */
function Summary() {
  const entries = selectedEntries(useTab((tab) => tab))
  const folders = entries.filter((entry) => entry.isDir).length
  const size = entries.reduce((sum, entry) => sum + entry.size, 0)
  return (
    <div className="empty">
      <strong>{entries.length.toLocaleString()}개 항목 선택</strong>
      <p>{[folders && `폴더 ${folders.toLocaleString()}개`, entries.length > folders && `파일 ${(entries.length - folders).toLocaleString()}개 · ${formatSize(size)}`].filter(Boolean).join(', ')}</p>
    </div>
  )
}

export function PreviewPane() {
  const many = useTab((tab) => tab.selection.size > 1)
  const here = useTab((tab) => (tab.error ? '' : tab.path))
  const path = useTab((tab) => (tab.selection.size === 1 ? [...tab.selection][0]! : null))
  // 같은 파일이 다시 저장되면 목록의 수정 시각이 바뀐다.
  const modified = useTab((tab) => tab.entries.find((entry) => entry.path === path)?.modified ?? 0)
  const { commands, status, released } = useStore(preview, (state) => state)
  const [file, setFile] = useState<FileInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [download, setDownload] = useState<string | null>(null)
  const dirty = useStore(documents, (state) => (path ? state.docs.get(path.toLowerCase())?.dirty ?? false : false))

  useEffect(() => {
    if (!path) return
    let live = true
    // 방향키를 누르고 있는 동안 지나가는 파일은 열지 않는다.
    const timer = setTimeout(() => {
      api.describe(path, download === path).then((next) => {
        if (!live) return
        setFile(next)
        setError(null)
      }, (reason) => {
        if (!live) return
        setFile(null)
        setError(errorText(reason))
      })
    }, 70)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [path, modified, download])

  const shown = path && file?.path === path ? file : null
  const visible = shown?.path ?? null
  useEffect(() => preview.set({ shown: visible }), [visible])
  // 글을 고치는 뷰어는 파일이 저장되어도 그대로 두어야 커서와 실행 취소 기록이 남는다.
  const editable = shown && candidates(shown)[0]?.can.includes('edit')
  return (
    <section className="preview" aria-label="미리보기">
      <header className="preview__bar">
        <span className="preview__name" title={path ?? undefined}>{shown?.name ?? ''}</span>
        {shown && dirty && <i className="unsaved" title="저장하지 않음" />}
        <span className="muted preview__status">{shown ? status : ''}</span>
        {shown && dirty && commands.save && <button type="button" className="btn btn--small btn--primary" title="저장 (Ctrl+S)" onClick={() => commands.save?.()}><FiSave />저장</button>}
        {commands.search && <button type="button" className="icon-btn" title="문서에서 찾기 (Ctrl+F)" aria-label="문서에서 찾기" onClick={() => commands.search?.()}><FiSearch /></button>}
        {commands.zoom && (
          <>
            <button type="button" className="icon-btn" title="축소 (Ctrl+-)" aria-label="축소" onClick={() => commands.zoom?.(-1)}><FiZoomOut /></button>
            <button type="button" className="icon-btn" title="확대 (Ctrl++)" aria-label="확대" onClick={() => commands.zoom?.(1)}><FiZoomIn /></button>
          </>
        )}
        {shown && shown.kind !== 'folder' && (
          <button type="button" className="btn btn--small" title="기본 프로그램으로 열기" onClick={() => void openEntry({ path: shown.path, isDir: false })}>
            <FiExternalLink />{OPEN_LABEL[shown.ext] ?? '열기'}
          </button>
        )}
      </header>
      <div className="preview__body">
        {many && <Summary />}
        {!path && !many && here && <FolderView key={here} path={here} auto={false} />}
        {!path && !many && !here && <div className="empty"><p>파일을 고르면 여기에 미리보기가 나타납니다</p></div>}
        {path && error && !shown && <div className="empty"><p>{error}</p></div>}
        {shown && !released && (
          <Viewer key={shown.kind === 'folder' ? `folder-${shown.path}` : editable ? `edit-${shown.path}` : `${shown.token}-${shown.modified}-${shown.kind}`} file={shown} onDownload={() => setDownload(shown.path)} />
        )}
      </div>
    </section>
  )
}
