import { api } from '../lib/api'
import { nameOf, rebase, samePath } from '../lib/paths'
import { readPreference, writePreference } from '../lib/preferences'
import { createStore } from '../lib/store'

export interface Favorite {
  path: string
  /** 사용자가 정한 이름. 없으면 폴더 이름을 쓴다. */
  label?: string
}

export const favorites = createStore<{ items: Favorite[]; missing: ReadonlySet<string> }>({
  items: readPreference('favorites'), missing: new Set(),
})

function save(items: Favorite[]): void {
  favorites.set({ items })
  writePreference('favorites', items)
}

export const labelOf = (item: Favorite) => item.label || nameOf(item.path)
export const isFavorite = (path: string, items = favorites.get().items) => items.some((item) => samePath(item.path, path))

export function addFavorites(paths: string[]): void {
  const added: Favorite[] = []
  for (const path of paths) if (path && !isFavorite(path) && !isFavorite(path, added)) added.push({ path })
  if (added.length) save([...favorites.get().items, ...added])
}

export const removeFavorite = (path: string) => save(favorites.get().items.filter((item) => !samePath(item.path, path)))
export const toggleFavorite = (path: string) => (isFavorite(path) ? removeFavorite(path) : addFavorites([path]))

/** 비워 두면 폴더 이름으로 돌아간다. */
export function renameFavorite(path: string, label: string): void {
  save(favorites.get().items.map((item) => (samePath(item.path, path) ? { path: item.path, ...(label.trim() && { label: label.trim() }) } : item)))
}

export function moveFavorite(from: number, to: number): void {
  const items = [...favorites.get().items]
  const [item] = items.splice(from, 1)
  if (!item) return
  items.splice(to, 0, item)
  save(items)
}

export function followFavorites(from: string, to: string): void {
  const { items } = favorites.get()
  if (items.some((item) => rebase(item.path, from, to))) save(items.map((item) => ({ ...item, path: rebase(item.path, from, to) ?? item.path })))
}

/** 없어진 폴더는 흐리게 보인다. 뽑아 둔 이동식 디스크일 수 있어 지우지는 않는다. */
export async function checkFavorites(): Promise<void> {
  const { items } = favorites.get()
  if (!items.length) return
  const found = await api.exist(items.map((item) => item.path)).catch(() => null)
  if (found) favorites.set({ missing: new Set(items.filter((_, index) => !found[index]).map((item) => item.path)) })
}
