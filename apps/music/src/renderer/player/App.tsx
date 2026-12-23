import { useState } from 'react'
import { FiMenu } from 'react-icons/fi'
import { formatDuration } from '@shared/format'
import type { PlayerState, Progress } from '@shared/types'
import { MenuButton } from '../components/Menu'
import { api } from '../lib/api'
import { usePreference } from '../lib/preferences'
import { useStore } from '../lib/store'
import { LcdTime } from '../skin/LcdTime'
import { Slider } from '../skin/Slider'
import { Titlebar } from '../skin/Titlebar'
import { openHome } from '../manager/actions'
import { attempt } from '../state/feedback'
import { account } from '../state/library'
import { currentTrack, cycleRepeat, player, progress, REPEAT_LABEL, toggleAutoplay, toggleShuffle, windows } from '../state/player'
import { Marquee } from './Marquee'
import { Spectrum } from './Spectrum'

const ICONS = {
  previous: 'M2 2h2v8H2zM10 2v8L4.5 6z', play: 'M3 1.5v9L10.5 6z', pause: 'M2.5 2h2.6v8H2.5zM6.9 2h2.6v8H6.9z', stop: 'M2.5 2.5h7v7h-7z', next: 'M8 2h2v8H8zM2 2v8l5.5-4z',
}
const Icon = ({ name }: { name: keyof typeof ICONS }) => <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor"><path d={ICONS[name]} /></svg>

const STATUS: Record<PlayerState['status'], string> = { stopped: '정지', loading: '불러오는 중', playing: '재생 중', paused: '일시정지' }

function timeText(time: Progress, status: PlayerState['status'], remaining: boolean): string {
  if (status === 'stopped') return '  :  '
  const seconds = Math.floor((remaining ? Math.max(0, time.durationMs - time.positionMs) : time.positionMs) / 1000)
  const minutes = Math.floor(seconds / 60)
  return `${remaining ? '-' : ' '}${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
}

function Buttons() {
  const button = (name: keyof typeof ICONS, label: string, run: () => Promise<void>) => (
    <button type="button" className="key" title={label} aria-label={label.split(' (')[0]} onClick={() => attempt(run)}><Icon name={name} /></button>
  )
  return (
    <div className="transport">
      {button('previous', '이전 곡 (Z)', api.previous)}
      {button('play', '재생 (X)', api.play)}
      {button('pause', '일시정지 (C)', api.toggle)}
      {button('stop', '정지 (V)', api.stop)}
      {button('next', '다음 곡 (B)', api.next)}
    </div>
  )
}

export function Player() {
  const state = useStore(player, (value) => value)
  const time = useStore(progress, (value) => value)
  const view = useStore(windows, (value) => value)
  const user = useStore(account, (value) => value)
  const [remaining, setRemaining] = usePreference('remaining', false)
  const [seeking, setSeeking] = useState<number | null>(null)
  const track = currentTrack(state)
  const position = state.status === 'stopped' ? 0 : time.positionMs
  const shown = { ...time, positionMs: seeking ?? position }
  const name = track ? `${track.artists.join(', ')}${track.artists.length ? ' - ' : ''}${track.title}` : 'Nemogrim Music'
  const message = seeking !== null ? `이동: ${formatDuration(seeking)} / ${formatDuration(time.durationMs)}` : state.ad ? '광고가 재생되고 있습니다' : name

  const menu = () => [
    { label: '항상 위', checked: view.alwaysOnTop, run: () => attempt(() => api.setAlwaysOnTop(!view.alwaysOnTop)) },
    { label: '두 배 크기', checked: view.scale === 2, run: () => attempt(() => api.setScale(view.scale === 2 ? 1 : 2)) },
    'separator' as const,
    { label: '추천 고르기…', disabled: user.status !== 'ready', run: openHome },
    { label: '재생목록 동기화', disabled: user.status !== 'ready' || user.syncing, run: () => attempt(api.sync) },
    user.status === 'ready' ? { label: '로그아웃', run: () => attempt(api.logout) } : { label: '로그인', run: () => attempt(api.login) },
  ]

  const titlebar = (
    <Titlebar
      title={view.shaded ? '' : 'NEMOGRIM MUSIC'} onDoubleClick={() => attempt(() => api.setShaded(!view.shaded))}
      left={<>
        {/* 접힌 창은 메뉴를 펼칠 높이가 없다. */}
        {!view.shaded && <MenuButton label="메뉴" className="" items={menu}><FiMenu /></MenuButton>}
        {view.shaded && <><span className="shade__time">{timeText(shown, state.status, remaining)}</span><Marquee key={message} text={message} /></>}
      </>}
    >
      <button type="button" title="최소화" aria-label="최소화" onClick={() => attempt(api.minimizeWindow)}>_</button>
      {view.managerVisible && !view.shaded && <button type="button" title="최대화 / 복원" aria-label="최대화" onClick={() => attempt(api.maximizeWindow)}>□</button>}
      <button type="button" title={view.shaded ? '플레이어 펼치기' : '한 줄로 접기'} aria-label="한 줄 접기" aria-pressed={view.shaded} onClick={() => attempt(() => api.setShaded(!view.shaded))}>{view.shaded ? '▾' : '▴'}</button>
      <button type="button" title="닫기" aria-label="닫기" onClick={() => attempt(api.hideWindow)}>×</button>
    </Titlebar>
  )
  if (view.shaded) return <div className="player player--shaded">{titlebar}</div>

  return (
    <div className="player">
      {titlebar}
      <div className="player__top">
        <div className="screen display">
          <div className="display__time">
            <svg className={`display__status display__status--${state.status}`} width="12" height="12" viewBox="0 0 12 12" role="img" aria-label={STATUS[state.status]}>
              <path d={ICONS[state.status === 'paused' ? 'pause' : state.status === 'stopped' ? 'stop' : 'play']} />
            </svg>
            <button type="button" title={remaining ? '남은 시간' : '지난 시간'} aria-label={`${remaining ? '남은 시간' : '지난 시간'} ${timeText(shown, state.status, remaining).trim()}`} onClick={() => setRemaining(!remaining)}>
              <LcdTime text={timeText(shown, state.status, remaining)} />
            </button>
          </div>
          <Spectrum active={state.status === 'playing'} />
        </div>
        <div className="player__info">
          <div className="screen player__title"><Marquee key={message} text={message} /></div>
          {user.status === 'signedOut'
            ? <button type="button" className="btn btn--primary" onClick={() => attempt(api.login)}>유튜브 뮤직 로그인</button>
            : <p className="player__detail">{track ? [track.album, formatDuration(time.durationMs || track.durationMs)].filter(Boolean).join(' · ') : '재생할 곡을 보관함에서 고르세요'}</p>}
          <div className="player__volume">
            <span>VOL</span>
            <Slider label="음량" text={`${state.volume}%`} value={state.volume} max={100} step={5} live onChange={(value) => attempt(() => api.setVolume(value))} />
            <span className="player__level">{state.volume}</span>
          </div>
        </div>
      </div>
      <Slider
        className="slider--seek" label="재생 위치" text={formatDuration(shown.positionMs)} value={position} max={time.durationMs} step={5000}
        disabled={state.status === 'stopped' || !time.durationMs} onChange={(value) => attempt(() => api.seek(value))} onDrag={setSeeking}
      />
      <div className="player__bottom">
        <Buttons />
        <button type="button" className="key" aria-pressed={state.shuffle} title="셔플 (S)" onClick={toggleShuffle}>SHUF</button>
        <button type="button" className="key" aria-pressed={state.repeat !== 'off'} title={`${REPEAT_LABEL[state.repeat]} (R)`} aria-label={REPEAT_LABEL[state.repeat]} onClick={cycleRepeat}>{state.repeat === 'one' ? 'REP1' : 'REP'}</button>
        <button type="button" className="key" aria-pressed={state.autoplay} title="추천 이어 듣기: 대기열이 끝나면 추천곡을 계속 재생" aria-label="추천 이어 듣기" onClick={toggleAutoplay}>AUTO</button>
        <button type="button" className="key" aria-controls="library" aria-expanded={view.managerVisible} title={view.managerVisible ? '보관함 접기' : '보관함 펼치기'} aria-label="보관함" onClick={() => attempt(api.toggleManager)}>PL</button>
      </div>
    </div>
  )
}
