import { join } from 'node:path'
import { BrowserWindow, screen, shell } from 'electron'
import type { WindowState } from '@shared/types'
import { PLAYER, restoreWindow, windowLayout, type SavedWindow, type WindowSettings } from './layout'

/** 플레이어와 접을 수 있는 보관함을 한 창에서 관리한다. */
export class MusicWindow {
  readonly window: BrowserWindow
  private readonly saved: SavedWindow
  private dragTimer: NodeJS.Timeout | null = null

  constructor(settings: WindowSettings | null, private readonly save: (value: SavedWindow) => void, private readonly changed: (state: WindowState) => void) {
    this.saved = restoreWindow(settings, screen.getPrimaryDisplay().workArea)
    const { bounds, expanded } = this.layout()
    const win = new BrowserWindow({
      ...bounds, title: 'Nemogrim Music', frame: false, show: false, backgroundColor: '#23232f',
      fullscreenable: false, resizable: expanded, maximizable: expanded, alwaysOnTop: this.saved.alwaysOnTop,
      webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
    })
    this.window = win
    win.removeMenu()
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('https://')) void shell.openExternal(url)
      return { action: 'deny' }
    })
    win.webContents.on('will-navigate', (event) => event.preventDefault())
    this.applyLayout()
    win.once('ready-to-show', () => {
      if (this.expanded && this.saved.maximized) win.maximize()
      win.show()
    })
    win.on('resized', () => {
      if (!this.expanded || win.isMaximized() || win.isMinimized()) return
      // 150% 배율에서 바깥 경계는 반올림 때문에 1px씩 커질 수 있다.
      const [width, height] = win.getContentSize()
      this.saved.library = { width, height: height - PLAYER.height * this.saved.scale }
      this.persist()
    })
    win.on('close', () => this.persist())
    win.on('closed', () => {
      if (this.dragTimer) clearInterval(this.dragTimer)
    })
  }

  get state(): WindowState {
    const { managerVisible, shaded, scale, alwaysOnTop } = this.saved
    return { managerVisible, shaded, scale, alwaysOnTop }
  }

  private get expanded(): boolean {
    return this.saved.managerVisible && !this.saved.shaded
  }

  private layout() {
    const area = screen.getDisplayNearestPoint(this.saved.position).workArea
    return windowLayout(this.saved, area)
  }

  private remember(): void {
    const win = this.window
    const { x, y } = win.getNormalBounds()
    this.saved.position = { x, y }
    if (this.expanded && !win.isMinimized()) this.saved.maximized = win.isMaximized()
  }

  private persist(): void {
    this.remember()
    this.save(this.saved)
  }

  private applyLayout(): void {
    const win = this.window
    const { bounds, expanded, minWidth, minHeight } = this.layout()
    if (win.isMaximized()) win.unmaximize()
    // 먼저 이전 최소 크기를 풀어야 작은 플레이어나 한 줄 높이로 돌아갈 수 있다.
    win.setMinimumSize(0, 0)
    win.setResizable(expanded)
    win.setMaximizable(expanded)
    if (expanded) win.setMinimumSize(minWidth, minHeight)
    win.setBounds(bounds)
    if (expanded && this.saved.maximized && win.isVisible()) win.maximize()
  }

  private update(view: Partial<WindowState>): void {
    this.remember()
    Object.assign(this.saved, view)
    this.applyLayout()
    this.save(this.saved)
    this.changed(this.state)
  }

  toggleLibrary(): void {
    this.update({ managerVisible: !this.saved.managerVisible })
  }

  setShaded(shaded: boolean): void {
    this.update({ shaded })
  }

  setScale(scale: 1 | 2): void {
    this.update({ scale: scale === 2 ? 2 : 1 })
  }

  setAlwaysOnTop(on: boolean): void {
    this.window.setAlwaysOnTop(on)
    this.saved.alwaysOnTop = on
    this.persist()
    this.changed(this.state)
  }

  /** 더블 클릭으로 한 줄 접기가 가능하도록 제목 표시줄의 이동을 직접 처리한다. */
  dragStart(): void {
    this.dragEnd()
    if (this.window.isMaximized()) return
    const start = screen.getCursorScreenPoint()
    const [left, top] = this.window.getPosition()
    const [width, height] = this.window.getContentSize()
    const snap = (value: number, min: number, max: number) =>
      Math.abs(value - min) <= 14 ? min : Math.abs(value - max) <= 14 ? max : value
    this.dragTimer = setInterval(() => {
      const cursor = screen.getCursorScreenPoint()
      const area = screen.getDisplayNearestPoint(cursor).workArea
      const x = snap(left + cursor.x - start.x, area.x, area.x + area.width - width)
      const y = snap(top + cursor.y - start.y, area.y, area.y + area.height - height)
      const [currentX, currentY] = this.window.getPosition()
      // setPosition은 매번 바깥 경계의 크기를 다시 읽어 배율에 따른 오차가 누적된다.
      if (x !== currentX || y !== currentY) this.window.setBounds({ x, y, width, height })
    }, 12)
  }

  dragEnd(): void {
    if (!this.dragTimer) return
    clearInterval(this.dragTimer)
    this.dragTimer = null
    this.persist()
  }
}
