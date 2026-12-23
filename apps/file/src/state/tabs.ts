import { samePath } from '../lib/paths'
import { readPreference } from '../lib/preferences'
import { closeTerminal, terminalRunning } from '../terminal/sessions'
import { forgetRequests, load, refresh, watchActive } from './explorer'
import { choose } from './feedback'
import { activeTab, createTab, findTab, rememberTabs, workspace, type Tab } from './workspace'

const closed: Pick<Tab, 'path' | 'sort' | 'back' | 'forward'>[] = []

export function activateTab(id: number): void {
  const tab = findTab(id)
  if (!tab || workspace.get().active === id) return
  workspace.set({ active: id })
  rememberTabs()
  if (!tab.loaded) {
    void load(id, tab.path, null)
    return
  }
  // 보지 않는 동안 바뀐 것을 반영한다.
  watchActive()
  void refresh()
}

export function openTab(path = '', options: { background?: boolean; at?: number } = {}): void {
  const tab = createTab(path)
  workspace.set(({ tabs, active }) => {
    const at = options.at ?? tabs.findIndex((item) => item.id === active) + 1
    return { tabs: [...tabs.slice(0, at), tab, ...tabs.slice(at)] }
  })
  if (options.background) rememberTabs()
  else activateTab(tab.id)
}

export async function closeTab(id: number): Promise<void> {
  if (terminalRunning(id)) {
    const answer = await choose({
      title: '실행 중인 명령이 있습니다', body: '탭을 닫으면 이 탭의 터미널에서 실행 중인 명령도 끝납니다.',
      choices: [{ value: 'close', label: '끝내고 닫기', tone: 'danger' }],
    })
    if (!answer) return
  }
  const { tabs, active } = workspace.get()
  const index = tabs.findIndex((tab) => tab.id === id)
  if (index < 0) return
  const { path, sort, back, forward } = tabs[index]!
  if (path) closed.push({ path, sort, back, forward })
  closeTerminal(id)
  forgetRequests(id)
  const rest = tabs.filter((tab) => tab.id !== id)
  if (!rest.length) rest.push(createTab(''))
  if (active !== id) {
    workspace.set({ tabs: rest })
    rememberTabs()
    return
  }
  const next = rest[Math.min(index, rest.length - 1)]!
  workspace.set({ tabs: rest, active: next.id })
  rememberTabs()
  if (next.loaded) {
    watchActive()
    void refresh()
  } else void load(next.id, next.path, null)
}

export function reopenTab(): void {
  const last = closed.pop()
  if (!last) return
  const tab: Tab = { ...createTab(last.path, last.sort), back: last.back, forward: last.forward }
  workspace.set(({ tabs }) => ({ tabs: [...tabs, tab] }))
  activateTab(tab.id)
}

/** step만큼 옆 탭으로. 끝에서는 처음으로 돌아온다. */
export function cycleTab(step: number): void {
  const { tabs, active } = workspace.get()
  const index = tabs.findIndex((tab) => tab.id === active)
  activateTab(tabs[(index + step + tabs.length) % tabs.length]!.id)
}

export function pickTab(number: number): void {
  const { tabs } = workspace.get()
  const tab = number === 9 ? tabs.at(-1) : tabs[number - 1]
  if (tab) activateTab(tab.id)
}

export function moveTab(from: number, to: number): void {
  const tabs = [...workspace.get().tabs]
  const [tab] = tabs.splice(from, 1)
  if (!tab) return
  tabs.splice(to, 0, tab)
  workspace.set({ tabs })
  rememberTabs()
}

/** 설정에 따라 지난번 탭이나 정한 폴더를 연다. 폴더를 받아 켰으면 그 폴더의 탭을 앞에 보인다. */
export async function restoreTabs(given: { folder: string; select: string | null } | null): Promise<void> {
  const start = readPreference('start')
  const remembered = readPreference('tabs')
  const saved = start === 'tabs' && remembered.paths?.length ? remembered : null
  const paths = saved?.paths ?? [{ path: start === 'folder' ? readPreference('startFolder') : '', sort: undefined }]
  const tabs = paths.map(({ path, sort }) => createTab(path, sort))
  let active = tabs[saved?.active ?? 0] ?? tabs[0]!
  if (given) {
    const known = saved && tabs.find((tab) => samePath(tab.path, given.folder))
    active = known || createTab(given.folder)
    if (!saved) tabs.splice(0, tabs.length, active)
    else if (!known) tabs.push(active)
  }
  workspace.set({ tabs, active: active.id })
  await load(active.id, active.path, given?.select ?? null)
  // 기억한 폴더가 없어졌으면 내 PC에서 시작한다.
  if (activeTab().error && !given) await load(active.id, '', null)
}
