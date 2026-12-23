import type { Sort } from '../explorer/sort'
import { api } from './api'
import { createStore, useStore } from './store'

/** 저장 폴더의 settings.json에 남는 값과 기본값 */
const DEFAULTS = {
  sidebarWidth: 220,
  listWidth: 520,
  terminalHeight: 260,
  tabs: { paths: [] as { path: string; sort: Sort }[], active: 0 },
  favorites: [] as { path: string; label?: string }[],
  /** 시작할 때: 지난번 탭, 내 PC, startFolder 중 하나 */
  start: 'tabs' as 'tabs' | 'home' | 'folder',
  startFolder: '',
  showHidden: false,
  sort: { key: 'name', descending: false } as Sort,
  confirmDelete: false,
  textSize: 13,
  wrap: true,
  markdownSize: 15,
  /** 마크다운을 편집 화면으로 연다. */
  markdownSource: false,
  /** 터미널을 보인다. */
  terminal: true,
  terminalSize: 13,
  /** Rust 쪽이 터미널을 켤 때 읽는다. */
  shell: 'auto' as 'auto' | 'windows' | 'seven',
}

export type Preferences = typeof DEFAULTS
type Key = keyof Preferences

/** 글자 크기의 범위 */
export const SIZES = { textSize: [8, 32], markdownSize: [10, 32], terminalSize: [8, 32] } as const

export const preferences = createStore<Preferences>(DEFAULTS)

/** 화면을 그리기 전에 한 번 부른다. 사람이 고치다 형식이 어긋난 값은 기본값을 쓴다. */
export async function loadPreferences(): Promise<void> {
  const saved = await api.settings()
  const kind = (value: unknown) => (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value)
  const usable = (Object.keys(DEFAULTS) as Key[]).filter((key) => key in saved && kind(saved[key]) === kind(DEFAULTS[key]))
  preferences.set(Object.fromEntries(usable.map((key) => [key, saved[key]])))
}

export const readPreference = <K extends Key>(key: K): Preferences[K] => preferences.get()[key]

export function writePreference<K extends Key>(key: K, value: Preferences[K]): void {
  preferences.set({ [key]: value } as Partial<Preferences>)
  void api.setSetting(key, value)
}

/** 다음 실행에도 유지되는 값. 어디에서 바꾸든 쓰는 곳이 모두 따라간다. */
export function usePreference<K extends Key>(key: K): [Preferences[K], (value: Preferences[K]) => void] {
  return [useStore(preferences, (state) => state[key]), (value) => writePreference(key, value)]
}

/** 글자 크기를 한 단계 바꾼다. 0이면 기본값으로 돌아간다. */
export function stepSize(key: keyof typeof SIZES, step: 1 | -1 | 0): void {
  const [min, max] = SIZES[key]
  writePreference(key, step === 0 ? DEFAULTS[key] : Math.min(max, Math.max(min, readPreference(key) + step)))
}
