import { useEffect, useState, type DragEvent } from 'react'
import { FiDownloadCloud, FiFolder, FiMic, FiPlus, FiUploadCloud } from 'react-icons/fi'
import { engine } from './audio/player'
import { Feedback } from './components/Feedback'
import { Modal } from './components/Modal'
import { Splitter } from './components/Splitter'
import { PianoRoll } from './editor/PianoRoll'
import { QuantizeDialog } from './editor/QuantizeDialog'
import { SongList } from './editor/SongList'
import { Toolbar } from './editor/Toolbar'
import { TrackList } from './editor/TrackList'
import { InstrumentsDialog } from './instruments/InstrumentsDialog'
import { api } from './lib/api'
import { usePreference } from './lib/preferences'
import { useStore } from './lib/store'
import { ExportDialog } from './notation/ExportDialog'
import { ScoreView } from './notation/ScoreView'
import { handleKey, SHORTCUTS } from './shortcuts'
import { editor, flush, newSong, openSong } from './state/editor'
import { attempt, toast } from './state/feedback'
import { importFiles, isAudio, isScore } from './state/files'
import { library, refreshInstruments, refreshSongs } from './state/library'
import { view } from './state/view'
import { TranscribeDialog, transcription } from './transcribe/TranscribeDialog'

const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files')

/** 악보 파일은 곡으로 열고, 음원은 추출 창으로 보낸다. */
function openDropped(paths: string[]): void {
  const scores = paths.filter(isScore)
  const audio = paths.find(isAudio)
  if (scores.length) attempt(() => importFiles(scores))
  else if (audio) {
    if (transcription.get().running) toast('다른 음원을 추출하고 있습니다. 끝난 뒤에 다시 놓아 주세요.')
    else transcription.set({ path: audio })
    view.set({ dialog: 'transcribe' })
  } else {
    toast('MIDI, MusicXML 또는 음원 파일을 놓아 주세요', { tone: 'error' })
  }
}

function Welcome() {
  const orchestra = useStore(library, (state) => state.orchestra)
  return (
    <div className="empty welcome">
      <strong>무엇부터 할까요?</strong>
      <div className="welcome__actions">
        <button type="button" className="card" onClick={() => attempt(newSong)}><FiPlus /><strong>새 곡</strong><span>빈 피아노 롤에서 작곡합니다</span></button>
        <button type="button" className="card" onClick={() => attempt(() => importFiles(null))}><FiFolder /><strong>파일 열기</strong><span>MIDI나 MusicXML을 엽니다</span></button>
        <button type="button" className="card" onClick={() => view.set({ dialog: 'transcribe' })}><FiMic /><strong>음원에서 추출</strong><span>음원을 듣고 악보로 옮깁니다</span></button>
        {orchestra.status !== 'installed' && (
          <button type="button" className="card" onClick={() => view.set({ dialog: 'instruments' })}><FiDownloadCloud /><strong>관현악 악기 받기</strong><span>샘플 악기가 없으면 합성음으로 들립니다</span></button>
        )}
      </div>
    </div>
  )
}

function Help({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="단축키와 사용법" onClose={onClose} wide>
      <div className="help">
        {SHORTCUTS.map(([group, items]) => (
          <section key={group}><h3>{group}</h3>
            <dl>{items.map(([keys, text]) => <div key={keys}><dt>{keys}</dt><dd>{text}</dd></div>)}</dl>
          </section>
        ))}
        <section><h3>마우스</h3>
          <ul className="bullets">
            <li>그리기 도구로 빈 곳을 누르면 음표가 들어가고, 그대로 끌면 길이가 정해집니다.</li>
            <li>음표를 끌면 옮기고, 양 끝을 끌면 길이를 바꿉니다. Ctrl을 누르고 끌면 복사합니다.</li>
            <li>Shift를 누르고 누르면 여러 음표를 고릅니다. 빈 곳에서 끌면 상자 안의 음표를 고릅니다.</li>
            <li>위쪽 마디 눈금을 누르면 재생 위치가 옮겨지고, 끌면 반복할 구간이 됩니다. 두 번 누르면 구간이 사라집니다.</li>
            <li>그 아래 줄에서 템포, 박자, 조를 바꿉니다. 맨 아래 칸에서는 음의 세기를 끌어서 그립니다.</li>
          </ul>
        </section>
      </div>
    </Modal>
  )
}

export function App() {
  const [ready, setReady] = useState(false)
  const [ffmpegError, setFfmpegError] = useState<string | null>(null)
  const [help, setHelp] = useState(false)
  const [over, setOver] = useState(false)
  const [side, setSide] = usePreference('sideWidth', 290)
  const open = useStore(editor, (state) => state.song !== null)
  const { tab, dialog } = useStore(view, (state) => state)
  const running = useStore(transcription, (state) => state.running)
  const progress = useStore(transcription, (state) => state.progress)

  useEffect(() => {
    attempt(async () => {
      const environment = await api.getEnvironment()
      setFfmpegError(environment.ffmpegError)
      library.set({ orchestra: environment.orchestra })
      await Promise.all([refreshSongs(), refreshInstruments()])
      const [latest] = library.get().songs
      if (latest) await openSong(latest.id)
      setReady(true)
    })
    const onKey = (event: KeyboardEvent) => handleKey(event, () => setHelp(true))
    window.addEventListener('keydown', onKey)
    const stops = [
      api.on('instrumentsChanged', () => attempt(refreshInstruments)),
      api.on('orchestraChanged', (orchestra) => library.set({ orchestra })),
      api.on('closing', () => {
        engine.stop()
        void flush().finally(() => api.readyToClose())
      }),
    ]
    return () => {
      window.removeEventListener('keydown', onKey)
      stops.forEach((stop) => stop())
    }
  }, [])

  if (!ready) return <div className="loading"><span className="spinner" /> <Feedback /></div>
  const close = () => view.set({ dialog: null })
  return (
    <div
      className="app"
      onDragOver={(event) => {
        if (!hasFiles(event)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        setOver(true)
      }}
      onDragLeave={(event) => { if (!event.relatedTarget) setOver(false) }}
      onDrop={(event) => {
        setOver(false)
        if (!hasFiles(event)) return
        event.preventDefault()
        openDropped([...event.dataTransfer.files].map((file) => api.pathForFile(file)).filter(Boolean))
      }}
    >
      {ffmpegError && <div className="banner" role="alert">FFmpeg를 실행할 수 없어 샘플 등록, 음원 추출, MP3 저장이 되지 않습니다. ({ffmpegError})</div>}
      <Toolbar onHelp={() => setHelp(true)} />
      <div className="app__main">
        <aside className="side" style={{ width: side }}>
          <SongList />
          {open && <TrackList />}
          {running && dialog !== 'transcribe' && (
            <button type="button" className="status" onClick={() => view.set({ dialog: 'transcribe' })}>
              <span className="spinner spinner--small" /> 악보 추출 중{progress?.total ? ` ${Math.round((progress.completed / progress.total) * 100)}%` : '…'}
            </button>
          )}
        </aside>
        <Splitter axis="x" value={side} min={220} max={() => 480} onChange={setSide} label="목록 폭 조절" />
        <main className="app__content">
          {!open ? <Welcome /> : tab === 'roll' ? <PianoRoll /> : <ScoreView />}
        </main>
      </div>
      {dialog === 'instruments' && <InstrumentsDialog onClose={close} />}
      {dialog === 'transcribe' && <TranscribeDialog onClose={close} />}
      {dialog === 'export' && open && <ExportDialog onClose={close} />}
      {dialog === 'quantize' && open && <QuantizeDialog onClose={close} />}
      {help && <Help onClose={() => setHelp(false)} />}
      {over && !dialog && <div className="drop-overlay"><FiUploadCloud /><strong>여기에 놓으세요</strong><span>MIDI·MusicXML은 곡으로 열고, 음원은 악보로 추출합니다</span></div>}
      <Feedback />
    </div>
  )
}
