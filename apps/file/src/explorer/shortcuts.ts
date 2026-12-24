import type { Entry } from '../lib/api'
import { isTyping } from '../lib/keyboard'
import { readPreference } from '../lib/preferences'
import { goBack, goForward, goUp, openEntry, refresh, select, selectAll, selectTo, visibleEntries } from '../state/explorer'
import { feedback } from '../state/feedback'
import { copyFiles, createItem, deleteFiles, files, pasteFiles, startRename, undoFiles } from '../state/files'
import { showSettings, showTerminal } from '../state/layout'
import { preview } from '../state/preview'
import { closeTab, cycleTab, openTab, pickTab, reopenTab } from '../state/tabs'
import { activeTab, workspace } from '../state/workspace'

const PAGE = 15
let typed = { text: '', at: 0 }

/** 이어서 친 글자로 시작하는 다음 항목. 같은 글자를 반복하면 하나씩 넘어간다. */
export function typeahead(entries: Pick<Entry, 'name'>[], text: string, from: number): number {
  const repeated = text.length > 1 && [...text].every((letter) => letter === text[0])
  const needle = (repeated ? text[0]! : text).toLowerCase()
  const start = text.length === 1 || repeated ? from + 1 : Math.max(from, 0)
  for (let step = 0; step < entries.length; step += 1) {
    const index = (start + step) % entries.length
    if (entries[index]!.name.toLowerCase().startsWith(needle)) return index
  }
  return -1
}

function moveTo(entries: Entry[], index: number, extend = false): void {
  const entry = entries[Math.min(Math.max(index, 0), entries.length - 1)]
  if (entry) (extend ? selectTo : select)(entry.path)
}

function listKey(event: KeyboardEvent): boolean {
  const { cursor } = activeTab()
  const entries = visibleEntries()
  const index = entries.findIndex((entry) => entry.path === cursor)
  const extend = event.shiftKey
  switch (event.key) {
    case 'ArrowDown': moveTo(entries, index + 1, extend); return true
    case 'ArrowUp': moveTo(entries, index < 0 ? 0 : index - 1, extend); return true
    case 'PageDown': moveTo(entries, index + PAGE, extend); return true
    case 'PageUp': moveTo(entries, index - PAGE, extend); return true
    case 'Home': moveTo(entries, 0, extend); return true
    case 'End': moveTo(entries, entries.length - 1, extend); return true
    // 누르고 있을 때 같은 파일을 여러 번 실행하지 않는다.
    case 'Enter': if (index >= 0 && !event.repeat) void openEntry(entries[index]!); return true
    case 'Backspace': goUp(); return true
    case 'Delete': if (!event.repeat) void deleteFiles(event.shiftKey); return true
    case 'F2': startRename(); return true
    case 'Escape':
      select(null)
      files.set({ cut: new Set() })
      return true
  }
  if (event.key.length !== 1 || event.key === ' ') return false
  const now = Date.now()
  typed = { text: now - typed.at < 800 ? typed.text + event.key : event.key, at: now }
  const match = typeahead(entries, typed.text, index)
  if (match >= 0) moveTo(entries, match)
  return true
}

/** 목록에 초점이 있을 때의 Ctrl 단축키. 편집기와 입력 칸에서는 글자에 대한 동작이다. */
function listCommand(key: string): boolean {
  if (key === 'a') selectAll()
  else if (key === 'c') void copyFiles(false)
  else if (key === 'x') void copyFiles(true)
  else if (key === 'v') void pasteFiles()
  else if (key === 'z') void undoFiles()
  else return false
  return true
}

export type Zone = 'terminal' | 'preview' | 'typing' | 'list'

/** 단축키의 뜻은 초점이 있는 곳에 따라 다르다. */
export function zoneOf(target: EventTarget | null): Zone {
  if (!(target instanceof HTMLElement)) return 'list'
  if (target.closest('.terminal__host')) return 'terminal'
  if (target.closest('.preview')) return 'preview'
  return isTyping(target) ? 'typing' : 'list'
}

/** 어디에서나 되는 것. 터미널도 이 키는 받지 않는다. */
function anywhere(event: KeyboardEvent): boolean {
  if (!event.ctrlKey || event.altKey) return false
  if (event.key === 'Tab') cycleTab(event.shiftKey ? -1 : 1)
  else if (event.code === 'Backquote') showTerminal(!readPreference('terminal'))
  else return false
  return true
}

/** 브라우저의 인쇄, 새로 고침 등은 이 앱에 맞지 않는다. */
const browserOnly = (key: string) => ['p', 'r', 'g', 'o', 'u', 'j', 'n'].includes(key)
// 한글 입력 상태에서도 같은 자리의 키로 알아본다.
const letter = (event: KeyboardEvent) => (/^Key[A-Z]$/.test(event.code) ? event.code.slice(3).toLowerCase() : event.key.toLowerCase())

function withCtrl(event: KeyboardEvent, zone: Zone): boolean {
  const { commands } = preview.get()
  const key = letter(event)
  if (event.shiftKey && key === 'n') void createItem('newFolder')
  else if (event.shiftKey && key === 't') reopenTab()
  else if (key === 't') openTab()
  else if (key === 'w') void closeTab(workspace.get().active)
  else if (/^[1-9]$/.test(event.key)) pickTab(Number(event.key))
  else if (event.key === ',' || event.code === 'Comma') showSettings(true)
  else if (key === 's') commands.save?.()
  else if (key === 'f') commands.search?.()
  else if (key === '=' || key === '+') commands.zoom?.(1)
  else if (key === '-') commands.zoom?.(-1)
  else if (key === '0') commands.zoom?.(0)
  else if (zone === 'preview' && !isTyping(event.target) && (key === 'z' || key === 'y')) (key === 'y' || event.shiftKey ? commands.redo : commands.undo)?.()
  else if (zone === 'list' && !event.shiftKey && listCommand(key)) return true
  else return browserOnly(key)
  return true
}

function handle(event: KeyboardEvent): boolean {
  // 대화상자가 떠 있으면 그 안의 키만 듣는다. 새로 고침은 저장하지 않은 내용을 지우므로 막는다.
  if (feedback.get().question || document.querySelector('dialog, .menu')) {
    const key = letter(event)
    return event.key === 'F5' || (event.ctrlKey && !event.altKey && (key === 'f' || browserOnly(key)))
  }
  const zone = zoneOf(event.target)
  if (anywhere(event)) return true
  if (zone === 'terminal') return false
  if (event.ctrlKey && !event.altKey) return withCtrl(event, zone)
  // 편집기에서 Alt+↑↓는 줄을 옮긴다.
  if (event.altKey && !event.ctrlKey && !(zone === 'preview' && isTyping(event.target))) {
    if (event.key === 'ArrowLeft') goBack()
    else if (event.key === 'ArrowRight') goForward()
    else if (event.key === 'ArrowUp') goUp()
    else return false
    return true
  }
  if (event.key === 'F3') {
    const { commands } = preview.get();
    (event.shiftKey ? commands.previous : commands.next)?.()
    return true
  }
  if (event.key === 'F5') {
    void refresh()
    return true
  }
  // 문서를 보고 있을 때 방향키는 문서를 움직인다. Enter와 Space는 초점이 있는 버튼의 것이다.
  if (zone !== 'list' || event.isComposing || event.altKey) return false
  if ((event.target as HTMLElement).closest('button') && (event.key === 'Enter' || event.key === ' ')) return false
  return listKey(event)
}

export function installShortcuts(): () => void {
  const keydown = (event: KeyboardEvent) => {
    if (handle(event)) {
      event.preventDefault()
      event.stopPropagation()
    }
  }
  const mouse = (event: MouseEvent) => {
    // 마우스 옆 버튼
    if (event.button === 3) goBack()
    else if (event.button === 4) goForward()
    else return
    event.preventDefault()
  }
  window.addEventListener('keydown', keydown, true)
  window.addEventListener('mouseup', mouse, true)
  return () => {
    window.removeEventListener('keydown', keydown, true)
    window.removeEventListener('mouseup', mouse, true)
  }
}
