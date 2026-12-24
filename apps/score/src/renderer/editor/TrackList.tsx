import { useState, type DragEvent } from 'react'
import { FiMoreHorizontal, FiPlus } from 'react-icons/fi'
import { programName } from '@shared/gm'
import { resolveInstrument } from '@shared/instrument'
import type { Track } from '@shared/song'
import { Menu, MenuButton, type MenuEntry } from '../components/Menu'
import { Modal } from '../components/Modal'
import { ProgramSelect } from '../components/fields'
import { useStore } from '../lib/store'
import { addTrack, duplicateTrack, editor, moveTrack, patchTrack, removeTrack, selectTrack } from '../state/editor'
import { library } from '../state/library'
import { trackColor, view } from '../state/view'

const DRAG_TYPE = 'application/x-score-track'

/** 트랙이 실제로 내는 소리의 이름 */
function useSound(track: Track): string {
  const instruments = useStore(library, (state) => state.instruments)
  return resolveInstrument(track, instruments)?.name ?? `합성음 (${programName(track.program, track.drums)})`
}

/** 음색 번호와 실제로 쓸 악기를 정한다. */
function SoundDialog({ track, onClose }: { track: Track; onClose: () => void }) {
  const instruments = useStore(library, (state) => state.instruments)
  const auto = resolveInstrument({ ...track, instrumentId: null }, instruments)
  const usable = instruments.filter((item) => item.regions.length)
  return (
    <Modal title={`${track.name} — 악기`} onClose={onClose}>
      <div className="form">
        <label className="check">
          <input
            type="checkbox" checked={track.drums}
            onChange={(event) => patchTrack(track.id, { drums: event.target.checked, instrumentId: null })}
          /> 드럼·타악기 트랙 (음마다 다른 소리)
        </label>
        {!track.drums && (
          <label>음색 (MIDI와 악보에 저장)
            <ProgramSelect value={track.program} onChange={(program) => patchTrack(track.id, { program })} />
          </label>
        )}
        <label>이 앱에서 낼 소리
          <select
            className="field" value={track.instrumentId ?? ''}
            onChange={(event) => patchTrack(track.id, { instrumentId: event.target.value ? Number(event.target.value) : null })}
          >
            <option value="">자동 — {auto?.name ?? '합성음'}</option>
            <optgroup label="내 악기">{usable.filter((item) => item.source === 'user').map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</optgroup>
            <optgroup label="기본 악기">{usable.filter((item) => item.source !== 'user').map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</optgroup>
          </select>
        </label>
        {!auto && track.instrumentId === null && (
          <p className="muted">맞는 샘플 악기가 없어 합성음으로 들립니다. <button type="button" className="link" onClick={() => { onClose(); view.set({ dialog: 'instruments' }) }}>악기 등록하기</button></p>
        )}
        <footer className="modal__footer"><button type="button" className="btn btn--primary" onClick={onClose}>확인</button></footer>
      </div>
    </Modal>
  )
}

function TrackRow({ track, index, active, onSound }: { track: Track; index: number; active: boolean; onSound: () => void }) {
  const [name, setName] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [drop, setDrop] = useState<'above' | 'below' | null>(null)
  const sound = useSound(track)
  const items = (): MenuEntry[] => [
    { label: '이름 바꾸기', run: () => setName(track.name) },
    { label: '악기 바꾸기…', run: onSound },
    { label: '복제', run: () => duplicateTrack(track.id) },
    { label: '위로', disabled: index === 0, run: () => moveTrack(track.id, index - 1) },
    { label: '아래로', run: () => moveTrack(track.id, index + 2) },
    'separator',
    { label: '트랙 삭제', danger: true, run: () => removeTrack(track.id) },
  ]
  const finishName = () => {
    if (name?.trim() && name.trim() !== track.name) patchTrack(track.id, { name: name.trim().slice(0, 100) })
    setName(null)
  }
  const half = (event: DragEvent) => {
    const box = event.currentTarget.getBoundingClientRect()
    return event.clientY < box.top + box.height / 2 ? 'above' : 'below'
  }
  return (
    <li
      className={`track${active ? ' track--active' : ''}${drop ? ` track--${drop}` : ''}`} style={{ '--track': trackColor(index) } as React.CSSProperties}
      draggable={name === null} aria-current={active}
      onPointerDown={() => selectTrack(track.id)}
      onContextMenu={(event) => { event.preventDefault(); setMenu({ x: event.clientX, y: event.clientY }) }}
      onDragStart={(event) => {
        // 음량을 끌 때는 트랙을 옮기지 않는다.
        if (document.activeElement instanceof HTMLInputElement) return event.preventDefault()
        event.dataTransfer.setData(DRAG_TYPE, track.id)
        event.dataTransfer.effectAllowed = 'move'
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(DRAG_TYPE)) return
        event.preventDefault()
        setDrop(half(event))
      }}
      onDragLeave={() => setDrop(null)}
      onDrop={(event) => {
        const id = event.dataTransfer.getData(DRAG_TYPE)
        setDrop(null)
        if (id) moveTrack(id, half(event) === 'above' ? index : index + 1)
      }}
    >
      <div className="track__head">
        {name === null
          ? <strong className="track__name" title={track.name} onDoubleClick={() => setName(track.name)}>{track.name}</strong>
          : (
            <input
              className="field track__edit" autoFocus aria-label="트랙 이름" value={name} onChange={(event) => setName(event.target.value)} onBlur={finishName}
              onFocus={(event) => event.target.select()}
              onKeyDown={(event) => { if (event.key === 'Enter') finishName(); if (event.key === 'Escape') setName(null) }}
            />
          )}
        <button type="button" className="toggle" aria-pressed={track.mute} title="음소거" aria-label={`${track.name} 음소거`} onClick={() => patchTrack(track.id, { mute: !track.mute }, `mute-${track.id}`)}>M</button>
        <button type="button" className="toggle toggle--solo" aria-pressed={track.solo} title="솔로 (이 트랙만 듣기)" aria-label={`${track.name} 솔로`} onClick={() => patchTrack(track.id, { solo: !track.solo }, `solo-${track.id}`)}>S</button>
        <MenuButton items={items} label={`${track.name} 메뉴`} className="icon-btn icon-btn--small"><FiMoreHorizontal /></MenuButton>
      </div>
      <button type="button" className="track__sound" title="악기 바꾸기" onClick={onSound}>{sound}</button>
      <div className="track__mix">
        <input
          type="range" min={0} max={1} step={0.01} value={track.volume} aria-label={`${track.name} 음량`} title={`음량 ${Math.round(track.volume * 100)}%`}
          onChange={(event) => patchTrack(track.id, { volume: Number(event.target.value) }, `volume-${track.id}`)}
          onDoubleClick={() => patchTrack(track.id, { volume: 0.8 })}
        />
        <input
          type="range" className="track__pan" min={-1} max={1} step={0.05} value={track.pan} aria-label={`${track.name} 좌우`}
          title={track.pan === 0 ? '가운데' : `${track.pan < 0 ? '왼쪽' : '오른쪽'} ${Math.round(Math.abs(track.pan) * 100)}%`}
          onChange={(event) => patchTrack(track.id, { pan: Number(event.target.value) }, `pan-${track.id}`)}
          onDoubleClick={() => patchTrack(track.id, { pan: 0 })}
        />
      </div>
      {menu && <Menu {...menu} items={items()} onClose={() => setMenu(null)} />}
    </li>
  )
}

export function TrackList() {
  const tracks = useStore(editor, (state) => state.song?.tracks)
  const trackId = useStore(editor, (state) => state.trackId)
  const instruments = useStore(library, (state) => state.instruments)
  const [sound, setSound] = useState<string | null>(null)
  if (!tracks) return null
  const chosen = tracks.find((track) => track.id === sound)
  const add = (): MenuEntry[] => {
    const usable = instruments.filter((item) => item.regions.length)
    return [
      { label: '빈 트랙 (피아노)', run: () => addTrack({ name: '피아노' }) },
      { label: '드럼 트랙', run: () => addTrack({ name: '드럼', drums: true }) },
      usable.length > 0 && 'separator',
      ...usable.map((item) => ({ label: item.name, run: () => addTrack({ name: item.name, program: item.program, drums: item.drums, instrumentId: item.id }) })),
    ]
  }
  return (
    <section className="panel panel--grow">
      <header className="panel__head">
        <h3>트랙 {tracks.length > 0 && <small>{tracks.length}</small>}</h3>
        <MenuButton items={add} label="트랙 추가" className="icon-btn icon-btn--small"><FiPlus /></MenuButton>
      </header>
      <ul className="tracks">
        {tracks.map((track, index) => <TrackRow key={track.id} track={track} index={index} active={track.id === trackId} onSound={() => setSound(track.id)} />)}
        {!tracks.length && <li className="empty-note">트랙이 없습니다. +를 눌러 추가하세요.</li>}
      </ul>
      {chosen && <SoundDialog track={chosen} onClose={() => setSound(null)} />}
    </section>
  )
}
