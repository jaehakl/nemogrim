import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { BrowserWindow, screen, shell, type Rectangle } from 'electron'

const MINI = { width: 480, height: 270 }

export interface MainWindow {
  window: BrowserWindow
  setMini: (on: boolean) => void
}

function readBounds(file: string): (Rectangle & { maximized?: boolean }) | null {
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8')) as Rectangle & { maximized?: boolean }
    // 모니터 구성이 바뀌어 창이 화면 밖에 있으면 무시한다.
    const area = screen.getDisplayMatching(saved).workArea
    const visible = saved.x < area.x + area.width - 100 && saved.x + saved.width > area.x + 100 &&
      saved.y < area.y + area.height - 50 && saved.y >= area.y - 20
    return visible ? saved : null
  } catch {
    return null
  }
}

export function createMainWindow(dataDirectory: string, preload: string): MainWindow {
  const stateFile = join(dataDirectory, 'window.json')
  const saved = readBounds(stateFile)
  const window = new BrowserWindow({
    width: saved?.width ?? 1480,
    height: saved?.height ?? 920,
    ...(saved && { x: saved.x, y: saved.y }),
    minWidth: 980,
    minHeight: 620,
    show: false,
    backgroundColor: '#0d0f13',
    title: 'Nemogrim Video',
    autoHideMenuBar: true,
    webPreferences: {
      preload,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // 창이 가려져도 클립 전환 시점을 놓치지 않게 한다.
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  })
  window.removeMenu()
  if (saved?.maximized) window.maximize()
  window.once('ready-to-show', () => window.show())

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  // 파일이 잘못 드롭되어도 앱 화면이 다른 페이지로 바뀌지 않게 한다.
  window.webContents.on('will-navigate', (event) => event.preventDefault())

  let normalBounds: Rectangle | null = null
  let wasMaximized = false

  window.on('close', () => {
    const bounds = normalBounds ?? window.getNormalBounds()
    const maximized = normalBounds ? wasMaximized : window.isMaximized()
    try {
      writeFileSync(stateFile, JSON.stringify({ ...bounds, maximized }))
    } catch {
      // 창 위치 저장 실패는 다음 실행에 영향을 주지 않는다.
    }
  })

  function setMini(on: boolean): void {
    if (on === Boolean(normalBounds)) return
    if (on) {
      window.setFullScreen(false)
      wasMaximized = window.isMaximized()
      if (wasMaximized) window.unmaximize()
      normalBounds = window.getBounds()
      const area = screen.getDisplayMatching(normalBounds).workArea
      window.setMinimumSize(320, 180)
      window.setBounds({
        ...MINI, x: area.x + area.width - MINI.width - 24, y: area.y + area.height - MINI.height - 24,
      })
      window.setAlwaysOnTop(true, 'floating')
    } else if (normalBounds) {
      window.setAlwaysOnTop(false)
      window.setMinimumSize(980, 620)
      window.setBounds(normalBounds)
      if (wasMaximized) window.maximize()
      normalBounds = null
    }
  }

  return { window, setMini }
}
