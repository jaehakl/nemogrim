import { useEffect, useState, type DragEvent } from 'react'
import { FiSidebar, FiUploadCloud } from 'react-icons/fi'
import { SUBTITLE_EXTENSIONS } from '@shared/subtitles'
import type { Environment } from '@shared/types'
import { Feedback } from './components/Feedback'
import { Splitter } from './components/Splitter'
import { ExportDialog, ExportStatus, trackExports } from './editor/ExportDialog'
import { Timeline } from './editor/Timeline'
import { api, setMediaBase } from './lib/api'
import { usePreference } from './lib/preferences'
import { useStore } from './lib/store'
import { FavoriteDialog } from './library/FavoriteDialog'
import { InfoPanel } from './library/InfoPanel'
import { LibraryPanel } from './library/LibraryPanel'
import { Player } from './player/Player'
import { loadSubtitleFile } from './player/subtitleStore'
import { editor } from './state/editor'
import { attempt } from './state/feedback'
import { library, refreshLibrary, reportImport } from './state/library'
import { player } from './state/player'

const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files')

/** 창 어디에 놓아도 파일과 폴더의 경로를 등록한다. 재생 중 자막 하나를 놓으면 그 자막을 쓴다. */
function useFileDrop() {
  const [over, setOver] = useState(false)
  return {
    over,
    handlers: {
      onDragOver: (event: DragEvent) => {
        if (!hasFiles(event)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        setOver(true)
      },
      onDragLeave: (event: DragEvent) => {
        if (!event.relatedTarget) setOver(false)
      },
      onDrop: (event: DragEvent) => {
        if (!hasFiles(event)) return
        event.preventDefault()
        setOver(false)
        const paths = [...event.dataTransfer.files].map((file) => api.pathForFile(file)).filter(Boolean)
        if (!paths.length) return
        const extension = /\.[^.\\/]+$/.exec(paths[0])?.[0].toLowerCase() ?? ''
        if (paths.length === 1 && extension in SUBTITLE_EXTENSIONS && player.get().target) {
          attempt(() => loadSubtitleFile(paths[0]))
        } else {
          attempt(async () => reportImport(await api.addPaths(paths)))
        }
      },
    },
  }
}

export function App() {
  const [environment, setEnvironment] = useState<Environment | null>(null)
  const [listWidth, setListWidth] = usePreference('listWidth', 440)
  const [bottomHeight, setBottomHeight] = usePreference('bottomHeight', 270)
  const [listOpen, setListOpen] = usePreference('listOpen', true)
  const loaded = useStore(library, (state) => state.loaded)
  const editing = useStore(editor, (state) => state.editId !== null)
  const hasTarget = useStore(player, (state) => state.target !== null)
  const mini = useStore(player, (state) => state.mini)
  const fullscreen = useStore(player, (state) => state.fullscreen)
  const [tab, setTab] = useState<'info' | 'timeline'>('info')
  const drop = useFileDrop()

  useEffect(() => {
    attempt(async () => {
      const value = await api.getEnvironment()
      setMediaBase(value.mediaBase)
      await refreshLibrary()
      setEnvironment(value)
    })
    const stops = [
      api.on('libraryChanged', () => attempt(refreshLibrary)),
      api.on('fullscreenChanged', (on) => player.set({ fullscreen: on })),
      trackExports(),
    ]
    return () => stops.forEach((stop) => stop())
  }, [])

  // 편집본을 열면 타임라인을, 닫으면 정보를 보여준다.
  const [wasEditing, setWasEditing] = useState(editing)
  if (editing !== wasEditing) {
    setWasEditing(editing)
    setTab(editing ? 'timeline' : 'info')
  }

  if (!environment || !loaded) return <div className="loading"><span className="spinner" /> <Feedback /></div>

  const solo = mini || fullscreen
  const showBottom = !solo && (hasTarget || editing)
  return (
    <div className={`app${solo ? ' app--solo' : ''}${mini ? ' app--mini' : ''}`} {...drop.handlers}>
      {environment.ffmpegError && (
        <div className="banner" role="alert">
          FFmpeg를 실행할 수 없습니다. ffmpeg와 ffprobe를 설치하고 PATH에 추가한 뒤 앱을 다시 시작하세요. ({environment.ffmpegError})
        </div>
      )}
      <div className="app__main">
        {!solo && listOpen && (
          <>
            <aside className="app__list" style={{ width: listWidth }}><LibraryPanel /></aside>
            <Splitter axis="x" value={listWidth} min={300} max={() => window.innerWidth - 520} onChange={setListWidth} label="목록 폭 조절" />
          </>
        )}
        <main className="app__content">
          <Player listToggle={!solo && (
            <button type="button" className="icon-btn" title="목록 접기/펼치기" aria-label="목록 접기/펼치기" aria-pressed={listOpen}
              onClick={() => setListOpen(!listOpen)}><FiSidebar /></button>
          )} />
          {showBottom && (
            <>
              <Splitter axis="y" value={bottomHeight} min={150} max={() => window.innerHeight - 340} reverse onChange={setBottomHeight} label="아래쪽 높이 조절" />
              <section className="bottom" style={{ height: bottomHeight }}>
                <div className="tabs tabs--bottom" role="tablist">
                  <button type="button" role="tab" aria-selected={tab === 'info'} onClick={() => setTab('info')}>정보</button>
                  <button type="button" role="tab" aria-selected={tab === 'timeline'} onClick={() => setTab('timeline')}>편집 타임라인</button>
                  <ExportStatus />
                </div>
                {tab === 'info' ? <InfoPanel /> : <Timeline />}
              </section>
            </>
          )}
        </main>
      </div>
      {drop.over && (
        <div className="drop-overlay"><FiUploadCloud /><strong>여기에 놓으면 목록에 추가됩니다</strong><span>파일과 폴더를 여러 개 함께 놓을 수 있습니다. 원본은 복사하지 않습니다.</span></div>
      )}
      <FavoriteDialog />
      <ExportDialog />
      <Feedback />
    </div>
  )
}
