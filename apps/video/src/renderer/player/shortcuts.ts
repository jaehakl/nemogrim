import { useEffect } from 'react'
import { startOf } from '@shared/timeline'
import { api } from '../lib/api'
import { isTyping } from '../lib/keyboard'
import { createStore } from '../lib/store'
import { attempt, toast } from '../state/feedback'
import {
  addToEdit, clearMarks, cycleRepeat, engine, markedRange, player, playNeighbor, segmentsOf, selectedSourceRanges,
  setFullscreen, setMark, setMini,
} from '../state/player'
import { draftFavorite } from '../library/actions'
import { newClip } from '@shared/timeline'
import { setSubtitlesEnabled, shiftSubtitles, subtitles } from './subtitleStore'

export const shortcutHelp = createStore({ open: false })

export const SHORTCUTS: [string, [string, string][]][] = [
  ['재생', [
    ['Space', '재생 / 일시정지'], ['PgUp / PgDn', '이전 / 다음 항목'], ['[ / ]', '느리게 / 빠르게'], ['Backspace', '배속 1배로'], ['R', '반복 방식 바꾸기'],
  ]],
  ['탐색', [
    ['← / →', '5초'], ['Shift + ← / →', '1초'], ['Ctrl + ← / →', '30초'], [', / .', '한 프레임'], ['0 ~ 9', '0% ~ 90% 위치'], ['Home / End', '처음 / 끝'],
  ]],
  ['구간', [
    ['I / O', '구간 시작 / 끝 지정'], ['Esc', '구간 해제'], ['B', '즐겨찾기 등록'], ['E', '편집본에 넣기'],
  ]],
  ['화면·소리', [
    ['F · 더블클릭', '전체화면'], ['T', '항상 위 미니 창'], ['↑ / ↓ · 휠', '음량'], ['M', '음소거'], ['C', '현재 화면 저장'], ['V', '자막 켜기 / 끄기'], ['Z / X', '자막 0.5초 빠르게 / 느리게'],
  ]],
  ['편집 영상을 볼 때', [
    ['S', '재생헤드에서 나누기'], ['Q / W', '재생헤드 앞 / 뒤 잘라내기'], ['Delete', '선택한 클립 삭제'], ['Ctrl + D', '선택한 클립 복제'], ['Ctrl + A', '클립 모두 선택'], ['Ctrl + Z / Ctrl + Y', '실행 취소 / 다시 실행'], ['Ctrl + 휠', '타임라인 확대 / 축소'],
  ]],
  ['목록', [
    ['F2', '제목 바꾸기'], ['Ctrl + F', '검색'], ['Ctrl · Shift + 클릭', '여러 개 선택'],
  ]],
]

export function stepFrame(direction: 1 | -1): void {
  const source = engine.source()
  if (!source) return
  engine.pause()
  engine.seek(engine.getState().timeMs + (direction * 1000) / (source.segment.video.fps ?? 30))
}

export function saveSnapshot(): void {
  const source = engine.source()
  if (!source) return
  attempt(async () => {
    const path = await api.saveSnapshot(source.segment.video.id, source.timeMs)
    toast(`화면을 저장했습니다: ${path}`)
  })
}

export function addSelectionToEdit(): void {
  if (player.get().target?.type === 'edit') return toast('원본이나 즐겨찾기를 볼 때 편집본에 넣을 수 있습니다')
  attempt(async () => {
    await addToEdit(selectedSourceRanges().map((range) => newClip(range.video.id, range.inMs, range.outMs)))
    clearMarks()
  })
}

const REPEAT_LABEL = { off: '반복 안 함', one: '한 개 반복', all: '목록 전체 반복', section: '구간 반복' }

export function announceRepeat(): void {
  toast(REPEAT_LABEL[cycleRepeat()])
}

function changeRate(step: number): void {
  engine.setRate(engine.getState().rate + step)
  toast(`${engine.getState().rate}배속`)
}

/** 한글 입력 상태에서도 동작하도록 글자가 아닌 키 위치(code)로 판단한다. */
function handle(event: KeyboardEvent): boolean {
  const { timeMs, durationMs, volume, muted } = engine.getState()
  const jump = event.ctrlKey ? 30_000 : event.shiftKey ? 1000 : 5000
  switch (event.code) {
    case 'ArrowLeft': engine.seek(timeMs - jump); return true
    case 'ArrowRight': engine.seek(timeMs + jump); return true
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return false
  if (event.code === 'Slash' && event.shiftKey) {
    shortcutHelp.set({ open: true })
    return true
  }
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(event.code)
  if (digit) {
    engine.seek((durationMs * Number(digit[1])) / 10)
    return true
  }
  switch (event.code) {
    case 'Space': if (!event.repeat) engine.toggle(); return true
    case 'ArrowUp': engine.setVolume(volume + 0.05); return true
    case 'ArrowDown': engine.setVolume(volume - 0.05); return true
    case 'Comma': stepFrame(-1); return true
    case 'Period': stepFrame(1); return true
    case 'Home': engine.seek(0); return true
    case 'End': engine.seek(durationMs - 1000); return true
    case 'PageUp': playNeighbor(-1); return true
    case 'PageDown': playNeighbor(1); return true
    case 'BracketLeft': changeRate(-0.25); return true
    case 'BracketRight': changeRate(0.25); return true
    case 'Backspace': engine.setRate(1); return true
    case 'KeyM': engine.setMuted(!muted); return true
    case 'KeyR': announceRepeat(); return true
    case 'KeyF': setFullscreen(!player.get().fullscreen); return true
    case 'KeyT': setMini(!player.get().mini); return true
    case 'KeyI': setMark('in'); return true
    case 'KeyO': setMark('out'); return true
    case 'KeyB': draftFavorite(); return true
    case 'KeyE': if (!event.repeat) addSelectionToEdit(); return true
    case 'KeyC': if (!event.repeat) saveSnapshot(); return true
    case 'KeyV': setSubtitlesEnabled(!subtitles.get().enabled); return true
    case 'KeyZ': shiftSubtitles(-500); return true
    case 'KeyX': shiftSubtitles(500); return true
    case 'Escape':
      if (player.get().fullscreen) setFullscreen(false)
      else if (player.get().mini) setMini(false)
      else if (markedRange() || player.get().marks.inMs !== null) clearMarks()
      else return false
      return true
  }
  return false
}

export function usePlayerShortcuts(): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isTyping(event.target) || document.querySelector('dialog[open]')) return
      if (player.get().target && handle(event)) event.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

/** 편집본에서 이전/다음 클립 경계로 이동한다. */
export function jumpClip(step: 1 | -1): void {
  const segments = segmentsOf(player.get().target)
  const { index, timeMs } = engine.getState()
  // 클립 시작 직후에 '이전'을 누르면 앞 클립으로, 아니면 현재 클립의 처음으로 간다.
  const goal = step === 1 ? index + 1 : timeMs - startOf(segments, index) > 500 ? index : index - 1
  engine.seek(startOf(segments, Math.max(0, Math.min(goal, segments.length))))
}
