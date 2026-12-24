import { arrange, type Sort } from '../explorer/sort'
import { api, errorText, type Entry, type Place } from '../lib/api'
import { parentOf, samePath } from '../lib/paths'
import { readPreference, writePreference } from '../lib/preferences'
import { toastError } from './feedback'
import { usage } from './usage'
import { activeTab, findTab, patchTab, rememberTabs, workspace, type Tab } from './workspace'

const placeEntries = (places: Place[]): Entry[] =>
  places.map(({ name, path }) => ({ name, path, isDir: true, size: 0, modified: 0, hidden: false }))

let cache: { from: Tab; showHidden: boolean; sizes: ReadonlyMap<string, number> | undefined; visible: Entry[] } | null = null

/** 화면에 보이는 순서의 목록. 목록과 단축키가 같은 결과를 쓴다. */
export function visibleEntries(tab: Tab = activeTab(), showHidden = readPreference('showHidden')): Entry[] {
  const from = cache?.from
  const sizes = tab.sort.key === 'size' ? usage.get().sizes : undefined
  if (from && from.entries === tab.entries && from.sort === tab.sort && from.filter === tab.filter &&
    cache!.showHidden === showHidden && cache!.sizes === sizes && from.path === tab.path) return cache!.visible
  // 내 PC는 Windows가 준 순서를 그대로 쓴다.
  const visible = tab.path ? arrange(tab.entries, { ...tab, showHidden, sizes }) : tab.entries.filter((entry) => entry.name.includes(tab.filter))
  cache = { from: tab, showHidden, sizes, visible }
  return visible
}

/** 탭마다 마지막 요청 번호. 늦게 온 답을 버린다. */
const requests = new Map<number, number>()
const begin = (id: number) => {
  const request = (requests.get(id) ?? 0) + 1
  requests.set(id, request)
  return () => requests.get(id) === request && findTab(id) !== undefined
}
export const forgetRequests = (id: number) => requests.delete(id)

async function read(path: string): Promise<Entry[]> {
  if (path) return api.listDir(path)
  const places = await api.places()
  workspace.set({ places })
  return placeEntries(places)
}

const only = (path: string | null) => ({ selection: new Set(path ? [path] : []), cursor: path, anchor: path })

/** 폴더를 읽는 중인 탭과, 다 읽으면 고를 항목 */
const reading = new Map<number, string | null>()

export async function load(id: number, path: string, selected: string | null): Promise<void> {
  const current = begin(id)
  reading.set(id, selected)
  patchTab(id, { path, loaded: true, loading: true, error: null, filter: '', entries: [], scroll: 0, ...only(null) })
  try {
    const entries = await read(path)
    // 그 사이 다른 폴더로 옮겼으면 버린다.
    if (!current()) return
    patchTab(id, { entries, loading: false, ...only(entries.find((entry) => selected && samePath(entry.path, selected))?.path ?? null) })
  } catch (error) {
    if (current()) patchTab(id, { loading: false, error: errorText(error) })
  }
  if (!current()) return
  reading.delete(id)
  rememberTabs()
  watchActive()
}

/** 보고 있는 탭의 폴더만 감시한다. 다른 탭은 볼 때 다시 읽는다. */
export function watchActive(): void {
  api.watchDir(activeTab().path || null).catch(() => undefined)
}

export function navigate(path: string, selected: string | null = null, id = workspace.get().active): void {
  const tab = findTab(id)
  if (!tab) return
  if (samePath(tab.path, path) && !tab.error && tab.loaded) {
    if (selected) patchTab(id, only(selected))
    return
  }
  patchTab(id, { back: [...tab.back.slice(-99), { path: tab.path, selected: tab.cursor }], forward: [] })
  void load(id, path, selected)
}

function travel(from: 'back' | 'forward', to: 'back' | 'forward'): void {
  const tab = activeTab()
  const visit = tab[from].at(-1)
  if (!visit) return
  patchTab(tab.id, { [from]: tab[from].slice(0, -1), [to]: [...tab[to], { path: tab.path, selected: tab.cursor }] })
  void load(tab.id, visit.path, visit.selected)
}

export const goBack = () => travel('back', 'forward')
export const goForward = () => travel('forward', 'back')

/** 올라간 뒤에는 방금 있던 폴더가 선택되어 있다. */
export function goUp(): void {
  const { path } = activeTab()
  if (path) navigate(parentOf(path), path)
}

/** 선택과 스크롤을 유지한 채 목록만 새로 읽는다. chosen은 다시 읽은 다음 고를 항목이고, 목록에 하나도 없으면 고른 것을 그대로 둔다. */
export async function refresh(chosen?: string[]): Promise<void> {
  const { id, path } = activeTab()
  // 폴더를 여는 중이었으면 고를 항목과 폴더 감시까지 이어받는다.
  if (reading.has(id)) return load(id, path, chosen?.at(-1) ?? reading.get(id) ?? null)
  const current = begin(id)
  try {
    const entries = await read(path)
    if (!current()) return
    const tab = findTab(id)!
    const known = new Set(entries.map((entry) => entry.path))
    const wanted = chosen?.filter((item) => known.has(item)) ?? []
    const kept = wanted.length ? wanted : [...tab.selection].filter((item) => known.has(item))
    const keep = (item: string | null) => (item && known.has(item) ? item : null)
    patchTab(id, {
      entries, error: null, loading: false, selection: new Set(kept),
      cursor: wanted.at(-1) ?? keep(tab.cursor), anchor: wanted.at(-1) ?? keep(tab.anchor),
    })
  } catch (error) {
    if (current()) patchTab(id, { entries: [], loading: false, error: errorText(error) })
  }
}

/** 사용자가 무엇을 골랐는지 바뀔 때마다 늘어난다. 늦게 끝난 작업이 선택을 빼앗지 않게 한다. */
let choices = 0
export const choiceCount = () => choices

export function select(path: string | null): void {
  choices += 1
  patchTab(workspace.get().active, only(path))
}

/** Ctrl+클릭 */
export function toggleSelect(path: string): void {
  choices += 1
  const { id, selection } = activeTab()
  const next = new Set(selection)
  if (!next.delete(path)) next.add(path)
  patchTab(id, { selection: next, cursor: path, anchor: path })
}

/** Shift+클릭과 Shift+방향키. 시작점부터 여기까지 고른다. */
export function selectTo(path: string): void {
  choices += 1
  const { id, anchor, cursor } = activeTab()
  const entries = visibleEntries()
  const to = entries.findIndex((entry) => entry.path === path)
  const from = entries.findIndex((entry) => entry.path === (anchor ?? cursor))
  if (to < 0) return
  const start = from < 0 ? to : from
  const range = entries.slice(Math.min(start, to), Math.max(start, to) + 1)
  patchTab(id, { selection: new Set(range.map((entry) => entry.path)), cursor: path, anchor: entries[start]!.path })
}

export const selectAll = () => patchTab(workspace.get().active, { selection: new Set(visibleEntries().map((entry) => entry.path)) })

/** 거르기로 가려진 항목은 고른 것으로 치지 않는다. 안 보이는 파일을 지우면 안 된다. */
export const selectedEntries = (tab: Tab = activeTab()): Entry[] => visibleEntries(tab).filter((entry) => tab.selection.has(entry.path))

export const setFilter = (filter: string) => patchTab(workspace.get().active, { filter })

export function sortBy(key: Sort['key']): void {
  const { id, sort } = activeTab()
  const next = { key, descending: sort.key === key ? !sort.descending : key === 'modified' || key === 'size' }
  patchTab(id, { sort: next })
  writePreference('sort', next)
  rememberTabs()
}

export function toggleHidden(): void {
  writePreference('showHidden', !readPreference('showHidden'))
}

/** 더블클릭과 Enter. 폴더는 들어가고 파일은 Windows 탐색기처럼 연다. */
export async function openEntry(entry: Pick<Entry, 'path' | 'isDir'>): Promise<void> {
  if (entry.isDir) {
    navigate(entry.path)
    return
  }
  try {
    const opened = await api.openEntry(entry.path)
    if (opened.action === 'navigate') navigate(opened.path)
  } catch (error) {
    toastError(error)
  }
}
