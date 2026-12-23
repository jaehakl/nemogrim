import type { Sort } from '../explorer/sort'
import type { Entry, Place } from '../lib/api'
import { readPreference, writePreference } from '../lib/preferences'
import { createStore, useStore } from '../lib/store'

export interface Visit { path: string; selected: string | null }

export interface Tab {
  id: number
  /** 빈 문자열은 내 PC */
  path: string
  entries: Entry[]
  /** 되살린 탭은 처음 볼 때 읽는다. */
  loaded: boolean
  loading: boolean
  error: string | null
  selection: ReadonlySet<string>
  /** 마지막으로 고른 항목. 방향키는 여기서 움직인다. */
  cursor: string | null
  /** Shift로 범위를 고를 때의 시작점 */
  anchor: string | null
  filter: string
  sort: Sort
  scroll: number
  back: Visit[]
  forward: Visit[]
}

export interface Workspace {
  places: Place[]
  tabs: Tab[]
  active: number
}

let nextId = 1

export function createTab(path: string, sort = readPreference('sort')): Tab {
  return {
    id: nextId++, path, entries: [], loaded: false, loading: true, error: null,
    selection: new Set(), cursor: null, anchor: null, filter: '', sort, scroll: 0, back: [], forward: [],
  }
}

const first = createTab('')
export const workspace = createStore<Workspace>({
  places: [], tabs: [first], active: first.id,
})

export const activeTab = (state: Workspace = workspace.get()): Tab => state.tabs.find((tab) => tab.id === state.active)!
export const findTab = (id: number): Tab | undefined => workspace.get().tabs.find((tab) => tab.id === id)
export const useTab = <R>(selector: (tab: Tab) => R): R => useStore(workspace, (state) => selector(activeTab(state)))

export function patchTab(id: number, change: Partial<Tab>): void {
  workspace.set((state) => ({ tabs: state.tabs.map((tab) => (tab.id === id ? { ...tab, ...change } : tab)) }))
}

/** 다음에 켤 때 되살릴 것 */
export function rememberTabs(): void {
  const { tabs, active } = workspace.get()
  writePreference('tabs', { paths: tabs.map(({ path, sort }) => ({ path, sort })), active: tabs.findIndex((tab) => tab.id === active) })
}
