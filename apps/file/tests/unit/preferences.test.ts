import { beforeEach, expect, it, vi } from 'vitest'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('@tauri-apps/api/core', () => ({ invoke, Channel: class {} }))
const { loadPreferences, preferences, readPreference, stepSize, writePreference } = await import('../../src/lib/preferences')
const defaults = preferences.get()

beforeEach(() => {
  preferences.set(defaults)
  invoke.mockReset().mockResolvedValue(undefined)
})

it('저장한 값을 읽고, 없거나 형식이 다른 값은 기본값을 쓴다', async () => {
  invoke.mockResolvedValue({ textSize: 20, wrap: 'no', favorites: {}, tabs: null, shell: 'windows', window: { x: 1 } })
  await loadPreferences()
  expect(preferences.get()).toEqual({ ...defaults, textSize: 20, shell: 'windows' })
})

it('바꾸면 보고 있는 곳에 모두 알리고 파일에도 보낸다', () => {
  const seen = vi.fn()
  const stop = preferences.subscribe(() => seen(readPreference('textSize')))
  writePreference('textSize', 18)
  expect(seen).toHaveBeenCalledWith(18)
  expect(invoke).toHaveBeenCalledWith('set_setting', { key: 'textSize', value: 18 })
  stop()
})

it('글자 크기는 범위 안에서 움직이고 0이면 처음 크기다', () => {
  writePreference('terminalSize', 31)
  stepSize('terminalSize', 1)
  stepSize('terminalSize', 1)
  expect(readPreference('terminalSize')).toBe(32)
  stepSize('terminalSize', 0)
  expect(readPreference('terminalSize')).toBe(13)
})
