import { useState } from 'react'
import { FiDownloadCloud, FiPlay, FiPlus, FiTrash2 } from 'react-icons/fi'
import { FAR_SHIFT, spreadRegions, type Instrument, type InstrumentPatch, type Region } from '@shared/instrument'
import { ORCHESTRA, ORCHESTRA_ITEMS } from '@shared/orchestra'
import { createTrack, isBlackKey, parsePitch, pitchName } from '@shared/song'
import { engine } from '../audio/player'
import { CommitField, NumberField, ProgramSelect, Progress } from '../components/fields'
import { Modal } from '../components/Modal'
import { api } from '../lib/api'
import { useStore } from '../lib/store'
import { attempt, confirmAction, toast } from '../state/feedback'
import { library, refreshInstruments } from '../state/library'
import { LoopEditor } from './LoopEditor'

const LOWEST = 21
const HIGHEST = 108
const gigabytes = (value: number) => `${(value / 1e9).toFixed(2)}GB`

const update = (id: number, patch: InstrumentPatch) => attempt(() => api.updateInstrument(id, patch))
const listen = (instrument: Instrument, pitch: number, velocity = 100) =>
  void engine.audition(createTrack({ program: instrument.program, drums: instrument.drums, instrumentId: instrument.id }), pitch, velocity, 1.5)

/** 경로가 있으면 그 파일을, 없으면 고르는 창에서 고른 파일을 등록한다. */
export async function addSamples(id: number, paths: string[] | null): Promise<void> {
  const results = await api.addSamples(id, paths)
  await refreshInstruments()
  const failed = results.filter((item) => item.error)
  const unknown = results.filter((item) => !item.error && item.pitch === 'none')
  if (failed.length) toast(`${failed.length}개를 등록하지 못했습니다.\n${failed[0].name}: ${failed[0].error}`, { tone: 'error' })
  if (unknown.length) toast(`${unknown.length}개는 음을 알아내지 못했습니다. 원래 음을 직접 적어 주세요: ${unknown[0].name}`, { tone: 'error' })
  else if (results.length > failed.length) toast(`샘플 ${results.length - failed.length}개를 등록했습니다`)
}

/** 드롭한 소리 파일로 새 악기를 만든다. */
async function createFrom(paths: string[] | null): Promise<number> {
  const id = await api.createInstrument({ name: '새 악기', program: 0, drums: false })
  if (paths) await addSamples(id, paths)
  await refreshInstruments()
  return id
}

function OrchestraPanel() {
  const state = useStore(library, (value) => value.orchestra)
  if (state.status === 'running') {
    const text = state.phase === 'download' ? `받는 중 ${gigabytes(state.done)} / ${gigabytes(state.total)}` : state.phase === 'prepare' ? `소리 다듬는 중 ${state.done} / ${state.total}` : '목록을 읽는 중'
    return (
      <div className="notice">
        <strong>기본 관현악 악기</strong>
        <Progress done={state.done} total={state.total} label="기본 악기 받기" />
        <div className="form__row"><span className="muted">{text}</span><button type="button" className="btn btn--small" onClick={() => attempt(api.cancelOrchestra)}>멈추기</button></div>
      </div>
    )
  }
  if (state.status === 'installed') {
    return (
      <p className="muted credit">{ORCHESTRA.title} (CC0) ·{' '}
        <button
          type="button" className="link"
          onClick={() => attempt(async () => {
            if (await confirmAction({ title: '기본 악기를 모두 지울까요?', body: '받은 샘플 약 1.3GB를 지웁니다. 언제든 다시 받을 수 있습니다.', confirmLabel: '지우기', danger: true })) await api.removeOrchestra()
          })}
        >지우기</button>
      </p>
    )
  }
  return (
    <div className="notice">
      <strong>기본 관현악 악기</strong>
      <p className="muted">현악, 목관, 금관, 타악기, 피아노 등 {ORCHESTRA_ITEMS.length}종. 약 1.3GB. 누구나 자유롭게 쓸 수 있는 CC0 샘플({ORCHESTRA.title})입니다.</p>
      {state.error && <p className="error-text">{state.error}</p>}
      <button type="button" className="btn btn--primary btn--small" onClick={() => attempt(api.installOrchestra)}><FiDownloadCloud /> 받기</button>
    </div>
  )
}

/** 어느 건반이 어떤 샘플을 얼마나 옮겨 쓰는지 보여 준다. */
function KeyMap({ instrument, chosen }: { instrument: Instrument; chosen: Region | null }) {
  return (
    <div className="keymap" role="group" aria-label="건반별 샘플">
      {Array.from({ length: HIGHEST - LOWEST + 1 }, (_, index) => LOWEST + index).map((pitch) => {
        const covering = instrument.regions.filter((region) => pitch >= region.low && pitch <= region.high)
        const shift = covering.length ? Math.min(...covering.map((region) => Math.abs(pitch - region.root))) : Infinity
        const tone = !covering.length ? 'none' : shift === 0 ? 'root' : !instrument.drums && shift > FAR_SHIFT ? 'far' : 'near'
        return (
          <button
            key={pitch} type="button" className={`keymap__key keymap__key--${tone}${isBlackKey(pitch) ? ' keymap__key--black' : ''}${chosen && covering.includes(chosen) ? ' keymap__key--chosen' : ''}`}
            title={`${pitchName(pitch)}${covering.length ? ` — ${shift ? `${shift}반음 옮김` : '원래 음'}` : ' — 맡은 샘플 없음'}`} aria-label={pitchName(pitch)}
            onPointerDown={() => listen(instrument, pitch)}
          />
        )
      })}
    </div>
  )
}

const pitchField = { format: pitchName, parse: parsePitch }

function InstrumentEditor({ instrument }: { instrument: Instrument }) {
  const [index, setIndex] = useState<number | null>(null)
  const { id, regions, source } = instrument
  const own = source === 'user'
  const chosen = index === null ? null : (regions[index] ?? null)
  const patchRegion = (at: number, patch: Partial<Region>) => update(id, { regions: regions.map((region, place) => (place === at ? { ...region, ...patch } : region)) })
  return (
    <div className="instrument">
      <div className="instrument__fields">
        <label>이름<CommitField label="악기 이름" value={instrument.name} format={(value) => value} parse={(text) => text.trim() || null} onCommit={(name) => update(id, { name })} /></label>
        {!instrument.drums && <label>음색 (트랙과 자동으로 이어질 때 씀)<ProgramSelect value={instrument.program} onChange={(program) => update(id, { program })} /></label>}
        <label>시작 (초)<NumberField label="소리가 커지는 시간" value={instrument.attack} min={0} max={5} digits={3} onCommit={(attack) => update(id, { attack })} /></label>
        <label>여운 (초)<NumberField label="건반을 뗀 뒤 사라지는 시간" value={instrument.release} min={0.01} max={10} digits={2} onCommit={(release) => update(id, { release })} /></label>
        <label>음량 (dB)<NumberField label="악기 음량" value={instrument.gain} min={-40} max={40} digits={1} onCommit={(gain) => update(id, { gain })} /></label>
        <label className="check"><input type="checkbox" checked={instrument.oneShot} onChange={(event) => update(id, { oneShot: event.target.checked })} /> 음표 길이와 관계없이 끝까지 울림</label>
        {own && (
          <label className="check">
            <input type="checkbox" checked={instrument.drums} onChange={(event) => update(id, { drums: event.target.checked, regions: spreadRegions(regions, event.target.checked) })} /> 타악기 (건반마다 다른 소리)
          </label>
        )}
      </div>
      <KeyMap instrument={instrument} chosen={chosen} />
      <p className="legend"><i className="keymap__key--root" /> 원래 음 <i className="keymap__key--near" /> 가까운 음 <i className="keymap__key--far" /> {FAR_SHIFT}반음 넘게 옮겨 음색이 달라지는 음. 샘플을 더 넣으면 줄어듭니다.</p>
      {own && (
        <div className="button-row">
          <button type="button" className="btn btn--small btn--primary" onClick={() => attempt(() => addSamples(id, null))}><FiPlus /> 샘플 넣기…</button>
          <button type="button" className="btn btn--small" disabled={regions.length < 2} title="원래 음을 기준으로 건반을 나눕니다" onClick={() => update(id, { regions: spreadRegions(regions, instrument.drums) })}>건반 자동 배치</button>
          <span className="muted">소리 파일을 이 창에 끌어다 놓아도 됩니다.</span>
        </div>
      )}
      {regions.length > 0 && (
        <div className="samples">
          <table>
            <thead><tr><th /><th>샘플</th><th title="이 파일에 녹음된 음">원래 음</th><th title="음이 어긋난 정도(100이 반음)">보정</th><th>건반 범위</th><th>세기 범위</th><th>음량</th><th>반복</th>{own && <th />}</tr></thead>
            <tbody>
              {regions.map((region, at) => (
                <tr key={`${region.file}-${at}`} aria-selected={index === at} onClick={() => setIndex(at)}>
                  <td><button type="button" className="icon-btn icon-btn--small" aria-label={`${region.file} 듣기`} onClick={() => listen(instrument, region.root, Math.max(1, Math.round((region.velocityLow + region.velocityHigh) / 2)))}><FiPlay /></button></td>
                  <td className="samples__name" title={region.file}>{own ? region.file.replace(/^\w{8}_/, '') : region.file.split('/').at(-1)}</td>
                  {own ? (
                    <>
                      <td><CommitField label="원래 음" className="field--number" value={region.root} {...pitchField} onCommit={(root) => {
                        const next = regions.map((item, place) => (place === at ? { ...item, root, cents: 0 } : item))
                        update(id, { regions: spreadRegions(next, instrument.drums) })
                      }} /></td>
                      <td><NumberField label="음 보정(센트)" value={region.cents} min={-100} max={100} digits={1} onCommit={(cents) => patchRegion(at, { cents })} /></td>
                      <td className="samples__range"><CommitField label="가장 낮은 건반" className="field--number" value={region.low} {...pitchField} onCommit={(low) => patchRegion(at, { low: Math.min(low, region.high) })} />~<CommitField label="가장 높은 건반" className="field--number" value={region.high} {...pitchField} onCommit={(high) => patchRegion(at, { high: Math.max(high, region.low) })} /></td>
                      <td className="samples__range"><NumberField label="가장 약한 세기" value={region.velocityLow} min={0} max={127} onCommit={(velocityLow) => patchRegion(at, { velocityLow: Math.min(velocityLow, region.velocityHigh) })} />~<NumberField label="가장 센 세기" value={region.velocityHigh} min={0} max={127} onCommit={(velocityHigh) => patchRegion(at, { velocityHigh: Math.max(velocityHigh, region.velocityLow) })} /></td>
                      <td><NumberField label="샘플 음량(dB)" value={region.gain} min={-40} max={40} digits={1} onCommit={(gain) => patchRegion(at, { gain })} /></td>
                    </>
                  ) : (
                    <><td>{pitchName(region.root)}</td><td>{region.cents}</td><td>{pitchName(region.low)}~{pitchName(region.high)}</td><td>{region.velocityLow}~{region.velocityHigh}</td><td>{region.gain}</td></>
                  )}
                  <td>{region.loop ? '있음' : '—'}</td>
                  {own && <td><button type="button" className="icon-btn icon-btn--small" aria-label={`${region.file} 빼기`} onClick={(event) => { event.stopPropagation(); setIndex(null); update(id, { regions: regions.filter((_, place) => place !== at) }) }}><FiTrash2 /></button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {chosen && !instrument.oneShot && !instrument.drums && (
        <LoopEditor key={chosen.file} instrument={instrument} region={chosen} onChange={(loop) => patchRegion(index!, { loop })} />
      )}
    </div>
  )
}

export function InstrumentsDialog({ onClose }: { onClose: () => void }) {
  const instruments = useStore(library, (state) => state.instruments)
  const [id, setId] = useState<number | null>(null)
  const chosen = instruments.find((item) => item.id === id) ?? null
  const group = (title: string, items: Instrument[]) => items.length > 0 && (
    <>
      <h3>{title}</h3>
      <ul>
        {items.map((item) => (
          <li key={item.id}><button type="button" aria-current={item.id === id} onClick={() => setId(item.id)}><span>{item.name}</span><small>{item.regions.length}</small></button></li>
        ))}
      </ul>
    </>
  )
  return (
    <Modal title="샘플 악기" onClose={onClose} wide>
      <div
        className="instruments"
        onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); event.stopPropagation() } }}
        onDrop={(event) => {
          const paths = [...event.dataTransfer.files].map((file) => api.pathForFile(file)).filter(Boolean)
          if (!paths.length) return
          event.preventDefault()
          event.stopPropagation()
          attempt(async () => {
            if (chosen?.source === 'user') await addSamples(chosen.id, paths)
            else setId(await createFrom(paths))
          })
        }}
      >
        <aside className="instruments__list">
          <button type="button" className="btn btn--small" onClick={() => attempt(async () => setId(await createFrom(null)))}><FiPlus /> 새 악기</button>
          {group('내 악기', instruments.filter((item) => item.source === 'user'))}
          {group('기본 악기', instruments.filter((item) => item.source !== 'user'))}
          <OrchestraPanel />
        </aside>
        <div className="instruments__main">
          {chosen ? (
            <>
              <InstrumentEditor key={chosen.id} instrument={chosen} />
              {chosen.source === 'user' && (
                <button
                  type="button" className="btn btn--small btn--danger-text"
                  onClick={() => attempt(async () => {
                    if (await confirmAction({ title: `"${chosen.name}"을(를) 삭제할까요?`, body: '앱에 복사해 둔 샘플을 지웁니다. 원본 파일은 남습니다. 이 악기를 쓰던 트랙은 비슷한 악기나 합성음으로 들립니다.', confirmLabel: '삭제', danger: true })) await api.deleteInstrument(chosen.id)
                  })}
                >악기 삭제</button>
              )}
            </>
          ) : (
            <div className="empty">
              <strong>샘플로 악기 만들기</strong>
              <p>한 음을 녹음한 소리 파일을 넣으면 진동수를 바꿔 모든 음을 냅니다. 음은 자동으로 알아냅니다. 여러 음을 넣을수록 자연스럽습니다.</p>
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}
