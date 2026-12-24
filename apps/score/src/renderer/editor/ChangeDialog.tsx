import { useState } from 'react'
import { keyName } from '@shared/key'
import { at, barAt, clamp, cleanKeys, cleanMeters, cleanTempos, MAX_BPM, MIN_BPM, type Song } from '@shared/song'
import { Modal } from '../components/Modal'
import { commit, editor } from '../state/editor'
import type { FlagKind } from './rollView'

export interface ChangeTarget { kind: FlagKind; tick: number; existing: boolean }

const TITLES: Record<FlagKind, string> = { tempo: '템포', meter: '박자', key: '조' }
const LISTS = { tempo: 'tempos', meter: 'meters', key: 'keys' } as const

/** 곡의 어느 지점부터 적용할 템포, 박자, 조를 정한다. */
export function ChangeDialog({ target, onClose }: { target: ChangeTarget; onClose: () => void }) {
  const { kind, tick, existing } = target
  const song = editor.get().song!
  const [bpm, setBpm] = useState(String(Math.round(at(song.tempos, tick).bpm * 100) / 100))
  const [meter, setMeter] = useState(() => at(song.meters, tick))
  const [key, setKey] = useState(() => at(song.keys, tick))
  const bar = barAt(song.meters, tick)
  const value = Number(bpm)
  const valid = kind !== 'tempo' || (Number.isFinite(value) && value >= MIN_BPM && value <= MAX_BPM)

  function apply(change: (song: Song) => Song) {
    commit(change)
    onClose()
  }

  return (
    <Modal title={`${TITLES[kind]} — ${bar.index + 1}마디${kind === 'tempo' && tick !== bar.tick ? ' 중간' : ''}부터`} onClose={onClose}>
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault()
          if (!valid) return
          apply((current) => (kind === 'tempo'
            ? { ...current, tempos: cleanTempos([...current.tempos, { tick, bpm: value }]) }
            : kind === 'meter'
              ? { ...current, meters: cleanMeters([...current.meters, { ...meter, tick }]) }
              : { ...current, keys: cleanKeys([...current.keys, { ...key, tick }]) }))
        }}
      >
        {kind === 'tempo' && (
          <label>1분에 4분음표 몇 번 (BPM)
            <input className="field" autoFocus inputMode="decimal" value={bpm} aria-invalid={!valid} onChange={(event) => setBpm(event.target.value)} />
          </label>
        )}
        {kind === 'meter' && (
          <div className="form__label">박자
            <div className="form__times">
              <input
                className="field field--number" type="number" min={1} max={32} autoFocus aria-label="한 마디의 박 수" value={meter.beats}
                onChange={(event) => setMeter({ ...meter, beats: clamp(Math.round(Number(event.target.value)) || 1, 1, 32) })}
              />
              /
              <select className="field field--number" aria-label="한 박의 음표" value={meter.unit} onChange={(event) => setMeter({ ...meter, unit: Number(event.target.value) })}>
                {[1, 2, 4, 8, 16, 32].map((unit) => <option key={unit}>{unit}</option>)}
              </select>
            </div>
          </div>
        )}
        {kind === 'key' && (
          <label>조
            <select
              className="field" autoFocus value={`${key.fifths},${key.minor}`}
              onChange={(event) => {
                const [fifths, minor] = event.target.value.split(',')
                setKey({ ...key, fifths: Number(fifths), minor: minor === 'true' })
              }}
            >
              {[false, true].map((minor) => (
                <optgroup key={String(minor)} label={minor ? '단조' : '장조'}>
                  {Array.from({ length: 15 }, (_, index) => index - 7).map((fifths) => (
                    <option key={fifths} value={`${fifths},${minor}`}>{keyName({ fifths, minor })}</option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
        )}
        <footer className="modal__footer">
          {existing && tick > 0 && (
            <button
              type="button" className="btn btn--danger-text"
              onClick={() => apply((current) => {
                const list = LISTS[kind]
                const rest = (current[list] as { tick: number }[]).filter((item) => item.tick !== tick)
                return { ...current, [list]: rest }
              })}
            >이 변화 지우기</button>
          )}
          <button type="button" className="btn" onClick={onClose}>취소</button>
          <button type="submit" className="btn btn--primary" disabled={!valid}>적용</button>
        </footer>
      </form>
    </Modal>
  )
}
