// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'

const invoke = vi.hoisted(() => vi.fn((_command: string, _args?: unknown): Promise<unknown> => Promise.resolve(null)))
vi.mock('@tauri-apps/api/core', () => ({ invoke, Channel: class {} }))
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(() => Promise.resolve(() => undefined)) }))

const { installShortcuts } = await import('../../src/explorer/shortcuts')
const { feedback } = await import('../../src/state/feedback')
const { preview } = await import('../../src/state/preview')
const { layout, showSettings } = await import('../../src/state/layout')
const { preferences, writePreference } = await import('../../src/lib/preferences')
const { activeTab, patchTab, workspace } = await import('../../src/state/workspace')

installShortcuts()
document.body.innerHTML = `
  <div class="files__scroll" tabindex="0"></div>
  <div class="terminal__host"><textarea></textarea></div>
  <div class="preview"><div class="viewer__scroll" tabindex="0"></div><div class="cm-content" contenteditable="true" tabindex="0"></div></div>
  <input type="text">`
const at = (selector: string) => document.querySelector<HTMLElement>(selector)!

/** 앱이 가져갔으면 true. 아니면 그 자리의 편집기나 터미널이 받는다. */
function press(selector: string, key: string, more: KeyboardEventInit = {}): boolean {
  const code = more.code ?? (/^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : key)
  return !at(selector).dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true, ...more }))
}
const called = () => invoke.mock.calls.map(([command]) => command)

describe('초점에 따른 단축키', () => {
  beforeEach(() => {
    const path = 'C:\\일\\가.txt'
    patchTab(activeTab().id, {
      path: 'C:\\일', loaded: true, loading: false, entries: [{ name: '가.txt', path, isDir: false, size: 1, modified: 1, hidden: false }],
      selection: new Set([path]), cursor: path,
    })
    invoke.mockClear()
  })

  it('문서를 보고 있을 때의 Ctrl+Z는 문서에 한 일을 되돌린다', () => {
    const [undo, redo] = [vi.fn(), vi.fn()]
    preview.set({ commands: { undo, redo } })
    expect(press('.viewer__scroll', 'z', { ctrlKey: true })).toBe(true)
    press('.viewer__scroll', 'y', { ctrlKey: true })
    press('.viewer__scroll', 'z', { ctrlKey: true, shiftKey: true })
    expect([undo.mock.calls.length, redo.mock.calls.length, called()]).toEqual([1, 2, []])
    expect(press('.cm-content', 'z', { ctrlKey: true })).toBe(false)
    preview.set({ commands: {} })
  })

  it('목록에서는 파일을, 편집기에서는 글자를 다룬다', () => {
    for (const [key, command] of [['c', 'clipboard_put'], ['x', 'clipboard_put'], ['z', 'undo_task']] as const) {
      invoke.mockClear()
      expect(press('.files__scroll', key, { ctrlKey: true })).toBe(true)
      expect(called()).toContain(command)
      invoke.mockClear()
      for (const place of ['.cm-content', 'input', '.terminal__host textarea']) expect(press(place, key, { ctrlKey: true })).toBe(false)
      expect(called()).toEqual([])
    }
  })

  it('편집기와 입력 칸에서 Delete와 Backspace가 파일을 건드리지 않는다', () => {
    for (const place of ['.cm-content', 'input', '.terminal__host textarea']) {
      for (const key of ['Delete', 'Backspace', 'Enter', 'F2']) expect(press(place, key)).toBe(false)
      expect(press(place, 'Delete', { shiftKey: true })).toBe(false)
    }
    expect(called()).toEqual([])
    expect(press('.files__scroll', 'Delete')).toBe(true)
    expect(invoke).toHaveBeenCalledWith('run_task', { task: { kind: 'delete', paths: ['C:\\일\\가.txt'], permanent: false } })
  })

  it('터미널은 탭 전환과 터미널 숨기기 말고는 모두 받는다', () => {
    for (const key of ['t', 'w', 's', 'f', 'r', 'a', '1']) expect(press('.terminal__host textarea', key, { ctrlKey: true })).toBe(false)
    expect(press('.terminal__host textarea', 'F5')).toBe(false)
    expect(press('.terminal__host textarea', 'Tab', { ctrlKey: true })).toBe(true)
    expect(press('.terminal__host textarea', '`', { ctrlKey: true, code: 'Backquote' })).toBe(true)
    expect(preferences.get().terminal).toBe(false)
  })

  it('Ctrl+,로 설정을 열고, 대화상자가 떠 있으면 그 안의 키만 듣는다', () => {
    expect(press('.files__scroll', ',', { ctrlKey: true, code: 'Comma' })).toBe(true)
    expect(layout.get().settings).toBe(true)
    showSettings(false)
    const dialog = document.body.appendChild(document.createElement('dialog'))
    for (const key of ['Delete', 'Enter', 'ArrowDown', 'F2']) expect(press('.files__scroll', key)).toBe(false)
    expect(press('.files__scroll', 'a', { ctrlKey: true })).toBe(false)
    expect(called()).not.toContain('run_task')
    // 새로 고침은 저장하지 않은 내용을 지운다.
    expect(press('.files__scroll', 'F5')).toBe(true)
    expect(press('.files__scroll', 'r', { ctrlKey: true })).toBe(true)
    dialog.remove()
  })

  it('삭제 전에 확인하기로 했으면 먼저 묻는다', async () => {
    writePreference('confirmDelete', true)
    press('.files__scroll', 'Delete')
    expect(feedback.get().question?.items).toEqual(['가.txt'])
    expect(called()).not.toContain('run_task')
    feedback.get().question!.resolve(null)
    await vi.waitFor(() => expect(feedback.get().question).toBeNull())
    expect(called()).not.toContain('run_task')
    press('.files__scroll', 'Delete')
    feedback.get().question!.resolve('delete')
    await vi.waitFor(() => expect(called()).toContain('run_task'))
    writePreference('confirmDelete', false)
  })

  it('Ctrl+S는 어디에서나 저장하고, 한글 입력 상태에서도 된다', () => {
    const save = vi.fn()
    preview.set({ commands: { save } })
    expect(press('.cm-content', 's', { ctrlKey: true })).toBe(true)
    expect(press('.files__scroll', 'ㄴ', { ctrlKey: true, code: 'KeyS' })).toBe(true)
    expect(save).toHaveBeenCalledTimes(2)
  })

  it('편집기의 Alt+↑는 줄을 옮기고, 목록에서는 상위 폴더로 간다', () => {
    expect(press('.cm-content', 'ArrowUp', { altKey: true })).toBe(false)
    expect(press('.files__scroll', 'ArrowUp', { altKey: true })).toBe(true)
    expect(activeTab().path).toBe('C:\\')
    expect(press('input', 't', { ctrlKey: true })).toBe(true)
    expect(workspace.get().tabs).toHaveLength(2)
  })
})
