import { engine, player } from './audio/player'
import { isTyping } from './lib/keyboard'
import {
  activeTrack, changeSelected, copySelected, duplicateSelected, editor, newSong, pasteAt, redo, selectNotes, shiftSelected, splitSelected, undo,
} from './state/editor'
import { attempt } from './state/feedback'
import { importFiles } from './state/files'
import { view } from './state/view'

export const SHORTCUTS: [group: string, items: [keys: string, text: string][]][] = [
  ['재생', [['Space', '재생 / 일시정지'], ['Home', '처음으로'], ['L', '구간 반복 켜기 / 끄기']]],
  ['편집', [
    ['1 / 2', '선택 / 그리기 도구'], ['Ctrl+A', '트랙의 음표 모두 선택'], ['Ctrl+C / X / V', '복사 / 잘라내기 / 재생 위치에 붙여넣기'],
    ['Ctrl+D', '이어서 복제'], ['Delete', '삭제'], ['↑ ↓', '반음 옮기기 (Shift는 한 옥타브)'], ['← →', '눈금 한 칸 옮기기'],
    ['S', '재생 위치에서 음표 나누기'], ['Q', '박자 맞추기'], ['Ctrl+Z / Ctrl+Y', '실행 취소 / 다시 실행'],
  ]],
  ['화면과 파일', [
    ['Ctrl+휠', '가로 확대'], ['Alt+휠', '세로 확대'], ['Shift+휠', '가로로 이동'], ['Tab', '피아노 롤 / 오선보'], ['G', '다른 트랙 겹쳐 보기'],
    ['Ctrl+N', '새 곡'], ['Ctrl+O', 'MIDI·MusicXML 열기'], ['Ctrl+E', '내보내기'], ['?', '이 도움말'],
  ]],
]

export function handleKey(event: KeyboardEvent, showHelp: () => void): void {
  if (event.defaultPrevented || document.querySelector('dialog[open], .menu')) return
  const control = event.ctrlKey || event.metaKey
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
  // 한글 입력 상태에서도 자판의 자리로 알아본다.
  const letter = /^Key([A-Z])$/.exec(event.code)?.[1].toLowerCase() ?? key
  const handled = () => event.preventDefault()

  if (control && letter === 'n') return handled(), attempt(newSong)
  if (control && letter === 'o') return handled(), attempt(() => importFiles(null))
  if (isTyping(event.target)) return
  if (key === '?') return handled(), showHelp()
  const { song, selected } = editor.get()
  if (!song) return
  const { grid, tab } = view.get()

  if (control) {
    if (letter === 'e') return handled(), view.set({ dialog: 'export' })
    if (letter === 'z') return handled(), event.shiftKey ? redo() : undo()
    if (letter === 'y') return handled(), redo()
    if (tab !== 'roll') return
    if (letter === 'a') return handled(), selectNotes(activeTrack(editor.get())?.notes.map((note) => note.id) ?? [])
    if (letter === 'c') return handled(), void copySelected()
    if (letter === 'x') return handled(), void (copySelected() && changeSelected(() => null))
    if (letter === 'v') return handled(), pasteAt(view.get().snap ? Math.round(engine.tick() / grid) * grid : engine.tick())
    if (letter === 'd') return handled(), duplicateSelected(grid)
    return
  }
  switch (event.code) {
    case 'Space':
      handled()
      if (player.get().playing) engine.pause()
      else void engine.play()
      return
    case 'Home':
      return handled(), engine.seek(0)
    case 'Tab':
      return handled(), view.set({ tab: tab === 'roll' ? 'score' : 'roll' })
    case 'KeyL': {
      const { loop, looping } = player.get()
      return engine.setLoop(loop, !looping)
    }
  }
  if (tab !== 'roll') return
  switch (event.code) {
    case 'Digit1': return view.set({ tool: 'select' })
    case 'Digit2': return view.set({ tool: 'draw' })
    case 'KeyG': return view.set({ ghosts: !view.get().ghosts })
    case 'KeyQ': return handled(), view.set({ dialog: 'quantize' })
    case 'KeyS': return splitSelected(engine.tick())
    case 'Escape': return selectNotes([])
    case 'Delete':
    case 'Backspace': return handled(), changeSelected(() => null)
  }
  if (!event.key.startsWith('Arrow') || !selected.size) return
  handled()
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    shiftSelected(0, (event.key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 12 : 1))
    const track = activeTrack(editor.get())
    const first = track?.notes.find((note) => selected.has(note.id))
    if (track && first) void engine.audition(track, first.pitch, first.velocity)
  } else {
    shiftSelected((event.key === 'ArrowRight' ? 1 : -1) * grid, 0)
  }
}
