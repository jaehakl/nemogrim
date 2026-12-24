import type { MenuEntry } from '../components/Menu'
import { api, type DropMode, type Entry, type Outcome, type Task } from '../lib/api'
import { contains, nameOf, parentOf, rebase, samePath } from '../lib/paths'
import { readPreference } from '../lib/preferences'
import { createStore } from '../lib/store'
import { dirtyDocs, dropDocs, moveDocs } from './documents'
import { choiceCount, navigate, openEntry, refresh, select, selectedEntries, watchActive } from './explorer'
import { checkFavorites, followFavorites, toggleFavorite, isFavorite } from './favorites'
import { choose, toast, toastError } from './feedback'
import { preview } from './preview'
import { openTab } from './tabs'
import { usage } from './usage'
import { activeTab, patchTab, rememberTabs, workspace } from './workspace'

/** renaming은 목록에서 이름을 고치는 중인 항목, asking은 창을 띄워 새 이름을 묻는 폴더, cut은 잘라내서 흐리게 보이는 항목 */
export const files = createStore<{ renaming: string | null; asking: string | null; cut: ReadonlySet<string> }>({ renaming: null, asking: null, cut: new Set() })

/** 폴더 안이 바뀐 횟수. 사이드바에서 펼쳐 둔 가지가 보고 다시 읽는다. */
export const folders = createStore<{ changes: ReadonlyMap<string, number> }>({ changes: new Map() })

export function noteChanged(paths: string[]): void {
  if (!paths.length) return
  const changes = new Map(folders.get().changes)
  for (const path of paths) changes.set(path.toLowerCase(), (changes.get(path.toLowerCase()) ?? 0) + 1)
  folders.set({ changes })
  // 보고 있는 용량이 옛것이 되었는지 다시 묻게 한다.
  void api.usageTouch(paths).then(() => usage.set(({ version }) => ({ version: version + 1 })), () => undefined)
}

/** 지우거나 이름을 바꾸면 Windows나 다른 프로그램이 길을 잃는 폴더. 문제가 없으면 null */
export function protection(path: string): string | null {
  if (!parentOf(path)) return '드라이브는 지우거나 이름을 바꿀 수 없습니다'
  const place = workspace.get().places.find((item) => item.kind === 'folder' && contains(path, item.path))
  if (!place) return null
  return samePath(place.path, path) ? `${place.name}은(는) Windows 기본 폴더라 지우거나 이름을 바꿀 수 없습니다` : `Windows 기본 폴더(${place.name})가 들어 있어 지우거나 이름을 바꿀 수 없습니다`
}

function allowed(paths: string[]): boolean {
  const reason = paths.map(protection).find(Boolean)
  if (reason) toast(reason, 'error')
  return !reason
}

/** 앱에서 옮긴 것을 탭, 즐겨찾기, 고치던 문서가 따라간다. */
export function follow(moved: [string, string][]): void {
  for (const [from, to] of moved) {
    moveDocs(from, to)
    followFavorites(from, to)
    const shift = (path: string) => rebase(path, from, to) ?? path
    for (const tab of workspace.get().tabs) {
      const visits = (list: typeof tab.back) => list.map((visit) => ({ path: shift(visit.path), selected: visit.selected && shift(visit.selected) }))
      patchTab(tab.id, { path: shift(tab.path), back: visits(tab.back), forward: visits(tab.forward) })
    }
  }
  if (moved.length) rememberTabs()
}

/** 미리보기 프로그램이 파일을 잡고 있으면 옮기거나 지울 수 없다. 하는 동안 미리보기를 닫는다. */
async function released<T>(paths: string[] | null, action: () => Promise<T>): Promise<T> {
  const { shown } = preview.get()
  const holds = shown !== null && (!paths || paths.some((path) => rebase(shown, path, path)))
  if (!holds) return action()
  preview.set({ released: true })
  try {
    // 화면이 뷰어를 치운 다음, 자식 프로세스가 파일을 놓을 때까지 기다린다.
    await new Promise((done) => setTimeout(done))
    await api.nativeHide().catch(() => undefined)
    return await action()
  } finally {
    preview.set({ released: false })
  }
}

async function finish(outcome: Outcome | null, untouched: () => boolean, chosen?: string[]): Promise<void> {
  if (!outcome) return
  follow(outcome.moved)
  if (outcome.moved.length) watchActive()
  dropDocs(outcome.removed)
  noteChanged([...new Set([...outcome.created, ...outcome.removed, ...outcome.moved.flat()].map(parentOf).filter(Boolean))])
  // 지운 폴더를 보고 있던 탭은 그 위로 옮긴다.
  for (const removed of outcome.removed) {
    for (const tab of workspace.get().tabs) if (tab.path && contains(removed, tab.path)) navigate(parentOf(removed), null, tab.id)
  }
  // 기다리는 동안 사용자가 다른 것을 골랐으면 그대로 둔다.
  await refresh(untouched() ? chosen ?? (outcome.created.length ? outcome.created : outcome.moved.map(([, to]) => to)) : undefined)
  void checkFavorites()
}

async function perform(paths: string[] | null, action: () => Promise<Outcome | null>, chosen?: (outcome: Outcome) => string[]): Promise<Outcome | null> {
  const before = choiceCount()
  const inside = paths?.some((path) => contains(path, activeTab().path)) ?? false
  try {
    // 감시하고 있는 폴더는 옮기거나 지우지 못할 수 있다.
    if (inside) await api.watchDir(null).catch(() => undefined)
    return await released(paths, async () => {
      const outcome = await action()
      await finish(outcome, () => choiceCount() === before, outcome && chosen ? chosen(outcome) : undefined)
      return outcome
    })
  } catch (error) {
    toastError(error)
    void refresh()
    return null
  } finally {
    if (inside) watchActive()
  }
}

const run = (task: Task, paths: string[]) => perform(paths, () => api.runTask(task))
const selectedPaths = () => selectedEntries().map((entry) => entry.path)

export async function copyFiles(cut: boolean, paths = selectedPaths()): Promise<void> {
  // 내 PC의 드라이브는 복사할 수 없다.
  if (!paths.length || !paths.every(parentOf)) return
  try {
    await api.clipboardPut(paths, cut)
    files.set({ cut: new Set(cut ? paths : []) })
    toast(`${paths.length}개 항목을 ${cut ? '잘라냈습니다' : '복사했습니다'}`)
  } catch (error) {
    toastError(error)
  }
}

export async function pasteFiles(folder = activeTab().path): Promise<void> {
  if (!folder) return
  const { cut } = files.get()
  const outcome = await perform([...cut], () => api.clipboardPaste(folder))
  if (outcome && !outcome.aborted) files.set({ cut: new Set() })
}

/** ask면 설정과 관계없이 묻는다. 목록에서 고른 것이 아니라 잘못 누르기 쉬운 폴더에 쓴다. */
export async function deleteFiles(permanent: boolean, paths = selectedPaths(), ask = false): Promise<void> {
  if (!paths.length || !allowed(paths)) return
  const unsaved = dirtyDocs().filter((doc) => paths.some((path) => rebase(doc.path, path, path)))
  if (unsaved.length) {
    const answer = await choose({
      title: '저장하지 않은 내용이 있습니다', body: '삭제하면 저장하지 않은 내용은 되돌릴 수 없습니다.', items: unsaved.map((doc) => nameOf(doc.path)),
      choices: [{ value: 'delete', label: '삭제', tone: 'danger' }],
    })
    if (!answer) return
  } else if (!permanent && (ask || readPreference('confirmDelete'))) {
    // 완전히 지울 때는 Windows가 묻는다.
    const answer = await choose({
      title: ask ? `${nameOf(paths[0]!)}을(를) 휴지통으로 보낼까요?` : `${paths.length}개 항목을 휴지통으로 보낼까요?`, items: ask ? paths : paths.slice(0, 20).map(nameOf),
      choices: [{ value: 'delete', label: '휴지통으로 보내기', tone: 'primary' }],
    })
    if (!answer) return
  }
  const outcome = await run({ kind: 'delete', paths, permanent }, paths)
  if (outcome?.removed.length && !permanent) toast(`${outcome.removed.length}개 항목을 삭제했습니다. Ctrl+Z로 되돌릴 수 있습니다`)
}

export function startRename(): void {
  const { cursor, selection, path } = activeTab()
  const target = cursor && selection.has(cursor) ? cursor : [...selection][0]
  if (target && path && allowed([target])) files.set({ renaming: target })
}

export async function renamePath(path: string, name: string | null): Promise<void> {
  if (name === null || name === nameOf(path) || !allowed([path])) return
  await run({ kind: 'rename', path, name }, [path])
}

export const askRename = (path: string) => allowed([path]) && files.set({ asking: path })

export async function finishRename(path: string, name: string | null): Promise<void> {
  if (files.get().renaming !== path) return
  files.set({ renaming: null })
  await renamePath(path, name)
}

export async function createItem(kind: 'newFolder' | 'newFile'): Promise<void> {
  const folder = activeTab().path
  if (!folder) return
  const outcome = await run({ kind, folder }, [])
  const made = outcome?.created[0]
  if (made && activeTab().selection.has(made)) files.set({ renaming: made })
}

export async function undoFiles(): Promise<void> {
  let label = ''
  const outcome = await perform(null, async () => {
    const undone = await api.undoTask()
    if (undone) label = undone[0]
    return undone?.[1] ?? null
  })
  if (outcome) toast(outcome.aborted ? `${label}의 일부만 되돌렸습니다` : `${label}을(를) 되돌렸습니다`)
  else if (!label) toast('되돌릴 작업이 없습니다')
}

export async function dropFiles(paths: string[], folder: string, mode: DropMode): Promise<void> {
  const here = activeTab().path
  // 다른 폴더에 놓았으면 지금 목록의 선택을 바꾸지 않는다.
  await perform(paths, () => api.dropFiles(paths, folder, mode), (outcome) => (folder === here ? [...outcome.created, ...outcome.moved.map(([, to]) => to)] : []))
}

/** 이 폴더를 열고 용량을 계산해 보여준다. */
export function analyze(path: string): void {
  navigate(path)
  select(null)
  usage.set({ wanted: path })
}

interface MenuTarget {
  entries: Pick<Entry, 'path' | 'isDir'>[]
  rename: () => void
  remove: (paths: string[]) => Promise<void>
}

/** Windows 메뉴를 띄우고, 앱이 할 일을 고르면 한다. x, y는 창 안쪽 기준의 CSS 픽셀이다. */
async function showMenu(x: number, y: number, { entries, rename, remove }: MenuTarget): Promise<void> {
  const paths = entries.map((entry) => entry.path)
  if (!paths.length) return
  const folder = entries.length === 1 && entries[0]!.isDir ? entries[0]! : null
  const extra = folder
    ? [
        { id: 'app:tab', label: '새 탭에서 열기' }, { id: 'app:favorite', label: isFavorite(folder.path) ? '즐겨찾기에서 제거' : '즐겨찾기에 추가' },
        { id: 'app:usage', label: '용량 분석' },
      ]
    : []
  const ratio = window.devicePixelRatio
  try {
    const chosen = await api.showMenu(paths, Math.round(x * ratio), Math.round(y * ratio), extra)
    if (chosen === 'app:tab') openTab(folder!.path)
    else if (chosen === 'app:favorite') toggleFavorite(folder!.path)
    else if (chosen === 'app:usage') analyze(folder!.path)
    else if (chosen === 'open') entries.forEach((entry, index) => (index ? openTab(entry.path, { background: true }) : void openEntry(entry)))
    else if (chosen === 'rename') rename()
    else if (chosen === 'delete') await remove(paths)
    else if (chosen === 'cut' || chosen === 'copy') await copyFiles(chosen === 'cut', paths)
    else if (chosen === 'paste') await pasteFiles(folder?.path)
    else if (chosen === null) void refresh()
  } catch (error) {
    toastError(error)
  }
}

/** 목록에서 고른 항목의 메뉴 */
export const openMenu = (x: number, y: number) => showMenu(x, y, { entries: selectedEntries(), rename: startRename, remove: (paths) => deleteFiles(false, paths) })

/** 목록 밖에 보이는 항목의 메뉴. 고른 것이 눈에 띄지 않으므로 지우기 전에 묻는다. */
export const openFolderMenu = (entry: Pick<Entry, 'path' | 'isDir'>, x: number, y: number, rename = () => void askRename(entry.path)) =>
  showMenu(x, y, { entries: [{ path: entry.path, isDir: entry.isDir }], rename, remove: (paths) => deleteFiles(false, paths, true) })

/** 폴더 하나를 다루는 앱 메뉴의 항목들 */
export const folderItems = (path: string, x: number, y: number): MenuEntry[] => [
  { label: '용량 분석', run: () => analyze(path) },
  { label: '경로 복사', run: () => void navigator.clipboard.writeText(path).then(() => toast('경로를 복사했습니다'), toastError) },
  { label: '폴더 이름 바꾸기…', run: () => void askRename(path) },
  { label: '폴더 삭제', danger: true, run: () => void deleteFiles(false, [path], true) },
  { label: '속성', run: () => void api.showProperties(path).catch(toastError) },
  { label: 'Windows 메뉴 더 보기…', run: () => void openFolderMenu({ path, isDir: true }, x, y) },
]

export const openInTab = (path: string) => openTab(path, { background: true })
