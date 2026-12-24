import { useState } from 'react'
import { writeMidiFile } from '@shared/midi'
import { packMxl, writeMusicXml } from '@shared/musicxml/write'
import { songEnd, type Song } from '@shared/song'
import type { ExportKind, PdfPage } from '@shared/types'
import { renderSong, toWav } from '../audio/render'
import { Progress } from '../components/fields'
import { Modal } from '../components/Modal'
import { api } from '../lib/api'
import { usePreference } from '../lib/preferences'
import { editor } from '../state/editor'
import { toast, toastError } from '../state/feedback'
import { library } from '../state/library'
import { Engraver } from './engraver'

const KINDS: { value: ExportKind; label: string; note: string }[] = [
  { value: 'mid', label: 'MIDI', note: '모든 음표의 시각과 세기를 그대로 담습니다. 다른 음악 프로그램에서 엽니다.' },
  { value: 'musicxml', label: 'MusicXML', note: 'MuseScore, Sibelius 같은 악보 프로그램용입니다. 음표는 오선보에 보이는 대로 저장합니다.' },
  { value: 'mxl', label: '압축 MusicXML', note: 'MusicXML과 같은 내용을 작은 파일로 저장합니다.' },
  { value: 'pdf', label: 'PDF 악보', note: 'A4 크기의 인쇄용 악보입니다.' },
  { value: 'wav', label: 'WAV 음원', note: '지금 들리는 그대로 24비트 음원으로 저장합니다. 음소거와 솔로도 반영합니다.' },
  { value: 'mp3', label: 'MP3 음원', note: '지금 들리는 그대로 320kbps로 저장합니다.' },
]

const withNotes = (song: Song): Song => ({ ...song, tracks: song.tracks.filter((track) => track.notes.length) })

async function drawPages(song: Song, title: string, parts: 'score' | 'parts' | 'all', landscape: boolean, onProgress: (done: number, total: number) => void): Promise<PdfPage[]> {
  const engraver = new Engraver()
  try {
    const books: { song: Song; title: string }[] = parts === 'parts' ? [] : [{ song, title }]
    if (parts !== 'score') for (const track of song.tracks) books.push({ song: { ...song, tracks: [track] }, title: `${title} — ${track.name}` })
    const pages: PdfPage[] = []
    for (const [index, book] of books.entries()) {
      const count = await engraver.load(book.song, book.title, songEnd(song), landscape)
      for (let page = 1; page <= count; page += 1) {
        pages.push({ svg: await engraver.page(page) })
        onProgress(index + page / count, books.length)
      }
    }
    return pages
  } finally {
    engraver.close()
  }
}

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const [kind, setKind] = usePreference<ExportKind>('exportKind', 'mid')
  const [parts, setParts] = usePreference<'score' | 'parts' | 'all'>('exportParts', 'score')
  const [landscape, setLandscape] = usePreference('exportLandscape', false)
  const [progress, setProgress] = useState<{ done: number; total: number; label: string } | null>(null)

  async function save() {
    const { song: full, title } = editor.get()
    if (!full) return
    const song = withNotes(full)
    if (!song.tracks.length) throw new Error('음표가 없는 곡은 내보낼 수 없습니다')
    const path = await api.chooseExport(kind, title)
    if (!path) return
    setProgress({ done: 0, total: 0, label: '만드는 중' })
    let failed: string[] = []
    if (kind === 'mid') {
      await api.writeExport(path, writeMidiFile(full, title))
    } else if (kind === 'musicxml' || kind === 'mxl') {
      const xml = writeMusicXml(song, title)
      await api.writeExport(path, kind === 'mxl' ? packMxl(xml) : new TextEncoder().encode(xml))
    } else if (kind === 'pdf') {
      const pages = await drawPages(song, title, parts, landscape, (done, total) => setProgress({ done, total, label: '악보 그리는 중' }))
      setProgress({ done: 0, total: 0, label: 'PDF 만드는 중' })
      await api.writePdf(path, pages, { landscape, title })
    } else {
      const rendered = await renderSong(song, library.get().instruments, (done, total) => setProgress(done < total ? { done, total, label: '샘플 읽는 중' } : { done: 0, total: 0, label: '연주하는 중' }))
      failed = rendered.failed
      setProgress({ done: 0, total: 0, label: '저장하는 중' })
      await api.writeExport(path, toWav(rendered))
    }
    if (failed.length) toast(`저장했지만 샘플 ${failed.length}개를 읽지 못해 빠졌습니다: ${failed[0]}`, { tone: 'error' })
    else toast(`저장했습니다: ${path.split(/[\\/]/).at(-1)}`, { action: { label: '폴더 열기', run: () => void api.revealExport(path) } })
    onClose()
  }

  return (
    <Modal title="내보내기" onClose={() => { if (!progress) onClose() }}>
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault()
          save().catch(toastError).finally(() => setProgress(null))
        }}
      >
        <div className="choices" role="radiogroup" aria-label="형식">
          {KINDS.map((item) => (
            <label key={item.value} className="choice">
              <input type="radio" name="kind" checked={kind === item.value} disabled={Boolean(progress)} onChange={() => setKind(item.value)} />
              <span><strong>{item.label}</strong><small>{item.note}</small></span>
            </label>
          ))}
        </div>
        {kind === 'pdf' && (
          <div className="form__row">
            <select className="field" aria-label="담을 악보" value={parts} onChange={(event) => setParts(event.target.value as typeof parts)}>
              <option value="score">총보</option><option value="parts">파트보 (트랙마다)</option><option value="all">총보와 파트보</option>
            </select>
            <select className="field" aria-label="용지 방향" value={landscape ? 'landscape' : 'portrait'} onChange={(event) => setLandscape(event.target.value === 'landscape')}>
              <option value="portrait">세로</option><option value="landscape">가로</option>
            </select>
          </div>
        )}
        {progress && <><Progress {...progress} /><p className="muted">{progress.label}</p></>}
        <footer className="modal__footer">
          <button type="button" className="btn" disabled={Boolean(progress)} onClick={onClose}>취소</button>
          <button type="submit" className="btn btn--primary" disabled={Boolean(progress)}>저장할 위치 고르기…</button>
        </footer>
      </form>
    </Modal>
  )
}
