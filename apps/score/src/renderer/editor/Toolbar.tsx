import { useEffect, useRef } from 'react'
import {
  FiCornerUpLeft, FiCornerUpRight, FiDownload, FiEdit2, FiFolder, FiHelpCircle, FiLayers, FiMic, FiMousePointer, FiMusic, FiPause, FiPlay, FiRepeat, FiSkipBack, FiVolume2,
} from 'react-icons/fi'
import { GRIDS } from '@shared/quantize'
import { at, barAt, PPQ, TempoMap } from '@shared/song'
import { engine, player, type Listening } from '../audio/player'
import { useStore } from '../lib/store'
import { editor, redo, undo } from '../state/editor'
import { attempt } from '../state/feedback'
import { view } from '../state/view'
import { importFiles } from '../state/files'

/** 지금 위치. 재생 중에는 화면을 다시 그리지 않고 글자만 바꾼다. */
function Position() {
  const bar = useRef<HTMLSpanElement>(null)
  const time = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    let frame = 0
    const update = () => {
      frame = requestAnimationFrame(update)
      const { song } = editor.get()
      if (!song || !bar.current || !time.current) return
      const tick = engine.tick()
      const now = barAt(song.meters, tick)
      const beat = Math.floor((tick - now.tick) / ((PPQ * 4) / now.meter.unit)) + 1
      const seconds = new TempoMap(song.tempos).seconds(tick)
      bar.current.textContent = `${now.index + 1}. ${beat}`
      time.current.textContent = `${Math.floor(seconds / 60)}:${(Math.floor(seconds * 10) / 10 % 60).toFixed(1).padStart(4, '0')}  ♩=${Math.round(at(song.tempos, tick).bpm)}`
    }
    update()
    return () => cancelAnimationFrame(frame)
  }, [])
  return <div className="position"><span ref={bar} title="마디. 박" /><small ref={time} /></div>
}

const LISTENING: { value: Listening; label: string; title: string }[] = [
  { value: 'song', label: '악보', title: '악보만 듣기' }, { value: 'both', label: '함께', title: '악보와 원본 음원을 함께 듣기' },
  { value: 'reference', label: '원본', title: '원본 음원만 듣기' },
]

export function Toolbar({ onHelp }: { onHelp: () => void }) {
  const open = useStore(editor, (state) => state.song !== null)
  const canUndo = useStore(editor, (state) => state.past.length > 0)
  const canRedo = useStore(editor, (state) => state.future.length > 0)
  const reference = useStore(editor, (state) => state.song?.reference ?? null)
  const { playing, loading, loop, looping, listening, volume } = useStore(player, (state) => state)
  const { tab, tool, grid, snap, ghosts } = useStore(view, (state) => state)
  return (
    <header className="toolbar">
      <div className="toolbar__group">
        <button type="button" className="btn btn--small" title="MIDI·MusicXML 열기 (Ctrl+O)" onClick={() => attempt(() => importFiles(null))}><FiFolder /> 열기</button>
        <button type="button" className="btn btn--small" title="음원에서 악보 추출" onClick={() => view.set({ dialog: 'transcribe' })}><FiMic /> 음원에서 추출</button>
        <button type="button" className="btn btn--small" title="내보내기 (Ctrl+E)" disabled={!open} onClick={() => view.set({ dialog: 'export' })}><FiDownload /> 내보내기</button>
        <button type="button" className="btn btn--small" title="샘플 악기 관리" onClick={() => view.set({ dialog: 'instruments' })}><FiMusic /> 악기</button>
      </div>
      {open && (
        <>
          <div className="toolbar__group toolbar__transport">
            <button type="button" className="icon-btn" title="처음으로 (Home)" aria-label="처음으로" onClick={() => engine.seek(0)}><FiSkipBack /></button>
            <button
              type="button" className="icon-btn icon-btn--play" title="재생/일시정지 (Space)" aria-label={playing ? '일시정지' : '재생'} disabled={loading}
              onClick={() => (playing ? engine.pause() : void engine.play())}
            >{loading ? <span className="spinner spinner--small" /> : playing ? <FiPause /> : <FiPlay />}</button>
            <button
              type="button" className="icon-btn" aria-pressed={looping} disabled={!loop} aria-label="구간 반복"
              title={loop ? '구간 반복 (L)' : '위쪽 마디 눈금을 끌어 반복할 구간을 정하세요'} onClick={() => engine.setLoop(loop, !looping)}
            ><FiRepeat /></button>
            <Position />
            <label className="volume" title={`전체 음량 ${Math.round(volume * 100)}%`}><FiVolume2 />
              <input type="range" min={0} max={1} step={0.01} value={volume} aria-label="전체 음량" onChange={(event) => engine.setVolume(Number(event.target.value))} />
            </label>
            {reference && (
              <div className="segmented" role="radiogroup" aria-label="들을 소리">
                {LISTENING.map((item) => (
                  <button key={item.value} type="button" role="radio" aria-checked={listening === item.value} title={item.title} onClick={() => engine.setListening(item.value)}>{item.label}</button>
                ))}
              </div>
            )}
          </div>
          <div className="toolbar__group">
            <button type="button" className="icon-btn" title="실행 취소 (Ctrl+Z)" aria-label="실행 취소" disabled={!canUndo} onClick={undo}><FiCornerUpLeft /></button>
            <button type="button" className="icon-btn" title="다시 실행 (Ctrl+Y)" aria-label="다시 실행" disabled={!canRedo} onClick={redo}><FiCornerUpRight /></button>
            {tab === 'roll' && (
              <>
                <div className="segmented" role="radiogroup" aria-label="도구">
                  <button type="button" role="radio" aria-checked={tool === 'select'} title="선택 (1)" aria-label="선택 도구" onClick={() => view.set({ tool: 'select' })}><FiMousePointer /></button>
                  <button type="button" role="radio" aria-checked={tool === 'draw'} title="그리기 (2)" aria-label="그리기 도구" onClick={() => view.set({ tool: 'draw' })}><FiEdit2 /></button>
                </div>
                <label className="toolbar__grid" title="눈금에 맞추기. Alt를 누른 채 끌면 잠시 꺼집니다">
                  <input type="checkbox" checked={snap} aria-label="눈금에 맞추기" onChange={(event) => view.set({ snap: event.target.checked })} />
                  <select className="field field--select" aria-label="눈금 간격" value={grid} onChange={(event) => view.set({ grid: Number(event.target.value) })}>
                    {GRIDS.map((item) => <option key={item.ticks} value={item.ticks}>{item.label}</option>)}
                  </select>
                </label>
                <button type="button" className="btn btn--small" title="박자 맞추기 (Q)" onClick={() => view.set({ dialog: 'quantize' })}>박자 맞추기</button>
                <button type="button" className="icon-btn" aria-pressed={ghosts} title="다른 트랙의 음표를 흐리게 겹쳐 보기 (G)" aria-label="다른 트랙 겹쳐 보기" onClick={() => view.set({ ghosts: !ghosts })}><FiLayers /></button>
              </>
            )}
          </div>
        </>
      )}
      <div className="toolbar__group toolbar__right">
        {open && (
          <div className="segmented" role="tablist" aria-label="보기">
            <button type="button" role="tab" aria-selected={tab === 'roll'} onClick={() => view.set({ tab: 'roll' })}>피아노 롤</button>
            <button type="button" role="tab" aria-selected={tab === 'score'} onClick={() => view.set({ tab: 'score' })}>오선보</button>
          </div>
        )}
        <button type="button" className="icon-btn" title="단축키와 사용법 (?)" aria-label="도움말" onClick={onHelp}><FiHelpCircle /></button>
      </div>
    </header>
  )
}
