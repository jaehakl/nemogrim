import { useEffect, useState } from 'react'
import type { ModelSize, TranscribePhase, TranscribeProgress, TranscriberState } from '@shared/types'
import { Progress } from '../components/fields'
import { Modal } from '../components/Modal'
import { api } from '../lib/api'
import { usePreference } from '../lib/preferences'
import { createStore, useStore } from '../lib/store'
import { attempt, confirmAction, toast, toastError } from '../state/feedback'
import { openTranscription } from '../state/files'
import { view } from '../state/view'
import { INSTRUMENTS } from './instruments'

/** 창을 닫아도 추출은 이어진다. */
export const transcription = createStore<{ path: string | null; running: boolean; progress: TranscribeProgress | null; startedAt: number }>({
  path: null, running: false, progress: null, startedAt: 0,
})
api.on('transcribeProgress', (progress) => transcription.set({ progress }))

const PHASES: Record<TranscribePhase, string> = {
  load: '모델 준비 중 (처음에는 모델을 받느라 오래 걸립니다)', beats: '박자 찾는 중', notes: '음표 찾는 중', write: '악보로 옮기는 중',
}
const MODELS: { value: ModelSize; label: string }[] = [
  { value: 'large', label: 'large — 가장 정확 (5.5GB, GPU 필요)' }, { value: 'medium', label: 'medium — 보통 (1.2GB)' }, { value: 'small', label: 'small — 빠름 (0.4GB, CPU용)' },
]
const fileName = (path: string) => path.split(/[\\/]/).at(-1)

async function start(path: string, model: ModelSize, instruments: string[]): Promise<void> {
  transcription.set({ running: true, progress: null, startedAt: Date.now() })
  try {
    const result = await api.transcribe(path, { model, instruments })
    const count = await openTranscription(result)
    if (!result.beats) toast('일정한 박자를 찾지 못해 120BPM 눈금에 놓았습니다. 음표의 시각은 원본과 같습니다.', { action: { label: '확인', run: () => {} } })
    // 기다리는 동안 다른 창을 열었으면 그대로 둔다.
    if (view.get().dialog === 'transcribe') view.set({ dialog: null })
    toast(`음표 ${count.toLocaleString()}개를 찾았습니다. 위쪽의 "원본"으로 원래 음원과 비교하며 고치세요.`, { action: { label: '확인', run: () => {} } })
  } catch (error) {
    if ((error as Error).message !== '취소되었습니다') toastError(error)
  } finally {
    transcription.set({ running: false, progress: null })
  }
}

function Token({ model, hasToken }: { model: ModelSize; hasToken: boolean }) {
  const [token, setToken] = useState('')
  const [open, setOpen] = useState(!hasToken)
  return (
    <div className="notice">
      <p>
        모델은 Hugging Face에서 받습니다. 처음 한 번 <button type="button" className="link" onClick={() => attempt(() => api.openModelPage(model))}>muscriptor-{model} 페이지</button>에서
        로그인하고 사용 조건에 동의하세요. {hasToken && !open && <>이 PC의 로그인 토큰을 씁니다. <button type="button" className="link" onClick={() => setOpen(true)}>다른 토큰 넣기</button></>}
      </p>
      {open && (
        <div className="form__row">
          <input className="field" type="password" placeholder="읽기용 토큰 (hf_…)" aria-label="Hugging Face 토큰" value={token} onChange={(event) => setToken(event.target.value)} />
          <button
            type="button" className="btn" disabled={!token.trim()}
            onClick={() => attempt(async () => {
              await api.setHuggingFaceToken(token)
              setToken('')
              setOpen(false)
              toast('토큰을 암호화해 저장했습니다')
            })}
          >저장</button>
        </div>
      )}
    </div>
  )
}

function Setup({ state }: { state: TranscriberState }) {
  if (state.status === 'installing') {
    return (
      <div className="form">
        <Progress done={0} total={0} label="설치 중" />
        <p className="muted progress-text">{state.message}</p>
        <p className="muted">큰 파일을 받는 동안에는 한동안 표시가 바뀌지 않습니다. 창을 닫아도 설치는 계속됩니다.</p>
        <footer className="modal__footer"><button type="button" className="btn" onClick={() => attempt(api.cancelInstallTranscriber)}>설치 중단</button></footer>
      </div>
    )
  }
  return (
    <div className="form">
      <p>채보 엔진 <strong>MuScriptor</strong>를 먼저 설치해야 합니다. 합주 음원에서 악기를 나눠 음표를 찾아 줍니다.</p>
      <ul className="bullets">
        <li>앱 전용 Python과 PyTorch를 앱 데이터 폴더에 받습니다. NVIDIA GPU가 있으면 약 5GB, 없으면 약 1GB입니다.</li>
        <li>음원은 이 PC 안에서만 처리하고 어디에도 보내지 않습니다.</li>
        <li>모델은 <strong>비상업용</strong>(CC BY-NC 4.0)입니다. 악보로 옮길 권리가 있는 음원에만 쓰세요.</li>
      </ul>
      {state.error && <p className="error-text">{state.error}</p>}
      <footer className="modal__footer"><button type="button" className="btn btn--primary" onClick={() => attempt(api.installTranscriber)}>설치</button></footer>
    </div>
  )
}

export function TranscribeDialog({ onClose }: { onClose: () => void }) {
  const [state, setState] = useState<TranscriberState | null>(null)
  const { path, running, progress, startedAt } = useStore(transcription, (value) => value)
  const [picked, setPicked] = usePreference<ModelSize | null>('model', null)
  const [instruments, setInstruments] = useState<string[]>([])
  const [now, setNow] = useState(0)
  useEffect(() => {
    api.getTranscriber().then(setState, toastError)
    return api.on('transcriberChanged', setState)
  }, [])
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [running])
  const model = picked ?? (state?.gpu ? 'large' : 'small')
  const elapsed = Math.max(0, Math.round((now - startedAt) / 1000))

  return (
    <Modal title="음원에서 악보 추출" onClose={onClose} wide>
      {!state && <span className="spinner" />}
      {state && state.status !== 'ready' && <Setup state={state} />}
      {state?.status === 'ready' && running && (
        <div className="form">
          <strong>{path && fileName(path)}</strong>
          <Progress done={progress?.completed ?? 0} total={progress?.total ?? 0} label="추출 진행" />
          <p className="muted">
            {PHASES[progress?.phase ?? 'load']}{progress?.total ? ` — ${Math.round((progress.completed / progress.total) * 100)}%` : ''} · {Math.floor(elapsed / 60)}분 {elapsed % 60}초 지남
          </p>
          <footer className="modal__footer">
            <button type="button" className="btn" onClick={() => attempt(api.cancelTranscribe)}>추출 중단</button>
            <button type="button" className="btn btn--primary" onClick={onClose}>창 닫고 계속하기</button>
          </footer>
        </div>
      )}
      {state?.status === 'ready' && !running && (
        <form className="form" onSubmit={(event) => { event.preventDefault(); if (path) void start(path, model, instruments) }}>
          <div className="form__row">
            <button type="button" className="btn" onClick={() => attempt(async () => { const next = await api.pickAudio(); if (next) transcription.set({ path: next }) })}>음원 고르기…</button>
            <span className="ellipsis" title={path ?? ''}>{path ? fileName(path) : '창에 파일을 끌어다 놓아도 됩니다'}</span>
          </div>
          <label>모델
            <select className="field" value={model} onChange={(event) => setPicked(event.target.value as ModelSize)}>
              {MODELS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
          <p className="muted">{state.gpu ? `${state.gpu}로 처리합니다.` : 'GPU가 없어 CPU로 처리합니다. 곡 길이보다 훨씬 오래 걸릴 수 있습니다.'}</p>
          <fieldset className="chips">
            <legend>들어 있는 악기 — 합주곡은 꼭 고르세요. 고르지 않으면 없는 악기의 음표가 많이 섞입니다.</legend>
            {INSTRUMENTS.map(([id, label]) => (
              <button
                key={id} type="button" className="chip" aria-pressed={instruments.includes(id)}
                onClick={() => setInstruments(instruments.includes(id) ? instruments.filter((item) => item !== id) : [...instruments, id])}
              >{label}</button>
            ))}
          </fieldset>
          <Token model={model} hasToken={state.hasToken} />
          <p className="muted">결과는 초안입니다. 음의 세기는 추출되지 않고, 합주가 복잡할수록 틀린 음이 늘어납니다. 모델은 비상업용입니다.</p>
          <footer className="modal__footer">
            <button
              type="button" className="btn btn--danger-text"
              onClick={() => attempt(async () => {
                if (await confirmAction({ title: '채보 엔진을 지울까요?', body: '받은 모델까지 지웁니다. 다시 쓰려면 새로 받아야 합니다.', confirmLabel: '지우기', danger: true })) await api.removeTranscriber()
              })}
            >엔진 지우기</button>
            <button type="submit" className="btn btn--primary" disabled={!path}>추출 시작</button>
          </footer>
        </form>
      )}
    </Modal>
  )
}
