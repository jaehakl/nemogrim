import type { FitAddon } from '@xterm/addon-fit'
import type { Terminal } from '@xterm/xterm'
import { api, errorText } from '../lib/api'
import { preferences, readPreference } from '../lib/preferences'
import { createStore } from '../lib/store'
import { navigate } from '../state/explorer'
import { choose } from '../state/feedback'
import { findTab, workspace } from '../state/workspace'
import { FolderSync } from './sync'

export interface SessionView {
  running: boolean
  /** 명령이 끝나면 옮길 폴더 */
  pending: string | null
  ended: string | null
}

interface Session {
  element: HTMLDivElement
  terminal: Terminal | null
  fit: FitAddon | null
  id: number | null
  sync: FolderSync | null
  stopped: boolean
}

/** 화면에 보일 상태. 탭 번호로 찾는다. */
export const terminals = createStore<{ views: ReadonlyMap<number, SessionView> }>({ views: new Map() })
const sessions = new Map<number, Session>()

function show(tab: number, view: SessionView | null): void {
  const views = new Map(terminals.get().views)
  if (view) views.set(tab, view)
  else views.delete(tab)
  terminals.set({ views })
}

export const terminalRunning = (tab: number) => terminals.get().views.get(tab)?.running ?? false
export const anyTerminalRunning = () => [...terminals.get().views.values()].some((view) => view.running)

const color = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

async function start(tab: number, session: Session): Promise<void> {
  const [{ Terminal }, { FitAddon }] = await Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit'), import('@xterm/xterm/css/xterm.css')])
  if (session.stopped) return
  const terminal = new Terminal({
    fontFamily: '"Cascadia Mono", Consolas, "Malgun Gothic", monospace', fontSize: readPreference('terminalSize'), scrollback: 5000, cursorBlink: true,
    theme: { background: color('--color-bg'), foreground: color('--color-text'), cursor: color('--color-accent'), selectionBackground: 'rgba(120, 150, 220, 0.4)' },
    // 링크는 열지 않는다. 앱 화면이 다른 페이지로 바뀌면 안 된다.
    linkHandler: { activate: () => undefined },
  })
  const fit = new FitAddon()
  terminal.loadAddon(fit)
  terminal.open(session.element)
  fit.fit()
  Object.assign(session, { terminal, fit })

  // 고른 글자가 있을 때의 Ctrl+C와, Ctrl+V는 브라우저의 복사와 붙여넣기에 맡긴다.
  terminal.attachCustomKeyEventHandler((event) => {
    if (event.type !== 'keydown' || !event.ctrlKey || event.altKey) return true
    const key = event.key.toLowerCase()
    return !(key === 'v' || (key === 'c' && terminal.hasSelection()))
  })
  session.element.addEventListener('copy', () => setTimeout(() => terminal.clearSelection()))

  const path = findTab(tab)?.path ?? ''
  const update = () => session.sync && show(tab, { running: session.sync.phase === 'running', pending: session.sync.pending, ended: null })
  // 앞의 것이 끝난 다음 보내야 빠르게 친 글자의 순서가 바뀌지 않는다.
  let queue = Promise.resolve()
  const send = (action: (id: number) => Promise<void>) => {
    queue = queue.then(() => (session.id === null ? undefined : action(session.id))).catch(() => undefined)
  }
  const sync = new FolderSync(path, {
    go: (folder) => send((id) => api.terminalGo(id, folder)),
    navigate: (folder) => navigate(folder, null, tab),
    changed: update,
  })
  session.sync = sync

  const end = (reason: string) => {
    if (session.stopped) return
    session.id = null
    show(tab, { running: false, pending: null, ended: reason })
  }
  let key = ''
  terminal.parser.registerOscHandler(7711, (data) => {
    const [given, name, ...rest] = data.split(';')
    if (!key || given !== key) return true
    if (name === 'at') sync.report(rest.join(';'))
    else if (name === 'ready') sync.ready()
    else if (name === 'run') sync.run()
    return true
  })
  // 열쇠를 받기 전에 온 출력은 잠시 둔다.
  const early: (Uint8Array | null)[] = []
  const receive = (bytes: Uint8Array | null) => {
    if (!key) early.push(bytes)
    else if (bytes) terminal.write(bytes, () => session.id !== null && void api.terminalDrawn(session.id, bytes.length))
    else end('터미널이 끝났습니다')
  }
  try {
    const opened = await api.terminalOpen(path || null, terminal.cols, terminal.rows, receive)
    if (session.stopped) {
      void api.terminalClose(opened.id)
      return
    }
    session.id = opened.id
    key = opened.key
    early.splice(0).forEach(receive)
  } catch (error) {
    end(errorText(error))
    return
  }
  terminal.onData((text) => send((id) => api.terminalWrite(id, text)))
  terminal.onResize(({ cols, rows }) => send((id) => api.terminalResize(id, cols, rows)))
  // 켜는 동안 옮긴 폴더를 따라간다.
  sync.follow(findTab(tab)?.path ?? '')
  update()
}

/** 탭의 터미널 요소. 처음 부를 때 셸을 켠다. */
export function openTerminal(tab: number): HTMLDivElement {
  const known = sessions.get(tab)
  if (known) return known.element
  const element = document.createElement('div')
  element.className = 'terminal__screen'
  // 여러 줄을 붙여 넣으면 줄마다 바로 실행된다. 먼저 묻는다.
  element.addEventListener('paste', (event) => {
    const { terminal } = session
    const text = event.clipboardData?.getData('text/plain') ?? ''
    if (!terminal || terminal.modes.bracketedPasteMode || !/[\r\n]/.test(text.trimEnd())) return
    event.preventDefault()
    event.stopPropagation()
    const lines = text.trimEnd().split(/\r\n?|\n/)
    void choose({
      title: `${lines.length}줄을 붙여 넣을까요?`, body: '줄마다 바로 실행됩니다.', items: lines.slice(0, 8),
      choices: [{ value: 'paste', label: '붙여 넣기', tone: 'primary' }],
    }).then((answer) => {
      if (answer) terminal.paste(text)
      terminal.focus()
    })
  }, true)
  const session: Session = { element, terminal: null, fit: null, id: null, sync: null, stopped: false }
  sessions.set(tab, session)
  show(tab, { running: false, pending: null, ended: null })
  // 크기를 재려면 화면에 붙은 다음이어야 한다.
  requestAnimationFrame(() => void start(tab, session))
  return element
}

export const fitTerminal = (tab: number) => sessions.get(tab)?.fit?.fit()

/** 글자 크기를 바꾸면 켜 둔 터미널도 모두 따라간다. */
preferences.subscribe(() => {
  const fontSize = readPreference('terminalSize')
  for (const { terminal, fit } of sessions.values()) {
    if (!terminal || terminal.options.fontSize === fontSize) continue
    terminal.options.fontSize = fontSize
    fit?.fit()
  }
})

export const focusTerminal = (tab: number) => sessions.get(tab)?.terminal?.focus()

export function closeTerminal(tab: number): void {
  const session = sessions.get(tab)
  if (!session) return
  session.stopped = true
  sessions.delete(tab)
  show(tab, null)
  if (session.id !== null) void api.terminalClose(session.id)
  session.terminal?.dispose()
  session.element.remove()
}

/** 목록이 옮겨질 때마다 그 탭의 터미널에 알린다. */
export function followTabs(): () => void {
  const seen = new Map<number, string>()
  return workspace.subscribe(() => {
    for (const { id, path } of workspace.get().tabs) {
      if (seen.get(id) === path) continue
      seen.set(id, path)
      sessions.get(id)?.sync?.follow(path)
    }
  })
}
