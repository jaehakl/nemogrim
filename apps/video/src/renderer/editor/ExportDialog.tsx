import { useState } from 'react'
import { FiAlertTriangle, FiCheck, FiX } from 'react-icons/fi'
import { formatDuration } from '@shared/format'
import { totalDuration } from '@shared/timeline'
import type { ExportJob, ExportOptions } from '@shared/types'
import { Modal } from '../components/Modal'
import { api } from '../lib/api'
import { usePreference } from '../lib/preferences'
import { createStore, useStore } from '../lib/store'
import { dialogs } from '../library/dialogs'
import { clipsOf, editor } from '../state/editor'
import { attempt, toast } from '../state/feedback'
import { library } from '../state/library'

const exportJobs = createStore<{ jobs: ExportJob[] }>({ jobs: [] })

function update(job: ExportJob): void {
  exportJobs.set(({ jobs }) => ({
    jobs: jobs.some((item) => item.id === job.id) ? jobs.map((item) => (item.id === job.id ? job : item)) : [...jobs, job],
  }))
}

const remove = (id: string) => exportJobs.set(({ jobs }) => ({ jobs: jobs.filter((job) => job.id !== id) }))

export function trackExports(): () => void {
  return api.on('exportProgress', (job) => {
    update(job)
    if (job.state === 'done') {
      toast(`"${job.title}" 내보내기를 마쳤습니다`, { action: { label: '폴더 열기', run: () => attempt(() => api.revealExport(job.id)) } })
    } else if (job.state === 'failed') {
      toast(`"${job.title}" 내보내기 실패: ${job.error}`, { tone: 'error' })
    }
    if (job.state === 'cancelled') remove(job.id)
  })
}

export function ExportStatus() {
  const jobs = useStore(exportJobs, (state) => state.jobs)
  return (
    <div className="exports">
      {jobs.map((job) => (
        <div key={job.id} className={`export-job export-job--${job.state}`} title={job.error ?? job.outputPath}>
          {job.state === 'done' ? <FiCheck /> : job.state === 'failed' ? <FiAlertTriangle /> : null}
          <span>{job.title}</span>
          {job.state === 'running' && <><progress value={job.progress} max={1} /><small>{Math.round(job.progress * 100)}%</small></>}
          {job.state === 'done' && <button type="button" className="link" onClick={() => attempt(() => api.revealExport(job.id))}>폴더 열기</button>}
          <button type="button" className="icon-btn icon-btn--small" aria-label={job.state === 'running' ? '내보내기 취소' : '닫기'} title={job.state === 'running' ? '내보내기 취소' : '닫기'}
            onClick={() => (job.state === 'running' ? attempt(() => api.cancelExport(job.id)) : remove(job.id))}><FiX /></button>
        </div>
      ))}
    </div>
  )
}

export function ExportDialog() {
  const editId = useStore(dialogs, (state) => state.exportEditId)
  return editId !== null && <ExportForm editId={editId} />
}

function ExportForm({ editId }: { editId: number }) {
  const edit = useStore(library, (state) => state.editById.get(editId))
  const history = useStore(editor, (state) => state.histories[editId])
  const [options, setOptions] = usePreference<ExportOptions>('export', { resolution: 'auto', fps: 'auto', quality: 'high' })
  const [busy, setBusy] = useState(false)
  const close = () => dialogs.set({ exportEditId: null })
  if (!edit) return null
  const clips = history ? clipsOf(editor.get(), editId) : edit.clips

  return (
    <Modal title="MP4로 내보내기" onClose={close}>
      <form className="form" onSubmit={(event) => {
        event.preventDefault()
        setBusy(true)
        attempt(async () => {
          try {
            const job = await api.startExport(editId, options)
            if (job) {
              update(job)
              close()
            }
          } finally {
            setBusy(false)
          }
        })
      }}>
        <p className="modal__text"><strong>{edit.title}</strong> · 클립 {clips.length}개 · {formatDuration(totalDuration(clips))}</p>
        <label>해상도
          <select className="field" value={options.resolution} onChange={(event) => setOptions({ ...options, resolution: event.target.value as ExportOptions['resolution'] })}>
            <option value="auto">자동 (가장 큰 클립에 맞춤)</option><option value="2160">4K (2160p)</option><option value="1440">1440p</option><option value="1080">1080p</option><option value="720">720p</option><option value="480">480p</option>
          </select>
        </label>
        <label>프레임 속도
          <select className="field" value={options.fps} onChange={(event) => setOptions({ ...options, fps: event.target.value as ExportOptions['fps'] })}>
            <option value="auto">자동 (가장 높은 클립에 맞춤)</option><option value="24">24fps</option><option value="30">30fps</option><option value="60">60fps</option>
          </select>
        </label>
        <label>품질
          <select className="field" value={options.quality} onChange={(event) => setOptions({ ...options, quality: event.target.value as ExportOptions['quality'] })}>
            <option value="high">높음</option><option value="normal">보통</option><option value="small">작은 파일</option>
          </select>
        </label>
        <p className="muted">화면비가 다른 클립은 잘리지 않도록 검은 여백을 넣습니다.</p>
        <footer className="modal__footer">
          <button type="button" className="btn" onClick={close}>취소</button>
          <button type="submit" className="btn btn--primary" disabled={busy || !clips.length}>저장 위치 선택…</button>
        </footer>
      </form>
    </Modal>
  )
}
