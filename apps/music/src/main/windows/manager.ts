import { join } from 'node:path'
import { BrowserWindow, screen, shell, type Rectangle } from 'electron'
import type { WindowState } from '@shared/types'
import { isDocked, snap, snapResize, type Rect } from './docking'

/** 확대 전 플레이어 크기. Windows는 테두리 없는 창도 약 31px보다 낮게 줄이지 못한다. */
const PLAYER = { width: 420, height: 168, shaded: 32 }
/** 처음에는 플레이어와 같은 폭으로 바로 아래에 붙는다. */
const LIBRARY = { height: 640, minWidth: PLAYER.width, minHeight: 380 }
/** 배율 때문에 생기는 반올림 오차로 보는 크기 */
const ROUNDING = 3
const WM_ENTERSIZEMOVE = 0x0231

interface Size {
  width: number
  height: number
}

export interface SavedWindows {
  player: { x: number; y: number }
  library: Rectangle
  libraryVisible: boolean
  docked: boolean
  shaded: boolean
  scale: 1 | 2
  alwaysOnTop: boolean
}

/** 플레이어 창과 관리 창의 위치, 붙이기, 크기를 맡는다. */
export class Windows {
  readonly player: BrowserWindow
  readonly library: BrowserWindow
  /**
   * 앱이 정한 창 크기. 화면 배율이 100%가 아니면 getBounds()가 1만큼 크게 읽힐 수 있어,
   * 읽은 크기를 다시 쓰면 창이 조금씩 커진다.
   */
  private readonly sizes: { player: Size; library: Size }
  private drag: { window: BrowserWindow; cursor: { x: number; y: number }; bounds: Rectangle; follower: Rectangle | null; timer: NodeJS.Timeout } | null = null
  private resizing: { cursor: { x: number; y: number }; bounds: Rectangle } | null = null
  private shaded: boolean
  private scale: 1 | 2
  private alwaysOnTop: boolean

  constructor(saved: SavedWindows | null, private readonly save: (value: SavedWindows) => void, private readonly changed: (state: WindowState) => void) {
    this.shaded = saved?.shaded ?? false
    this.scale = saved?.scale ?? 1
    this.alwaysOnTop = saved?.alwaysOnTop ?? false
    const area = screen.getPrimaryDisplay().workArea
    const size = this.playerSize()
    const total = size.height + LIBRARY.height
    const start = saved && this.isVisible({ ...saved.player, ...size })
      ? saved.player
      : { x: area.x + Math.max(0, Math.round((area.width - size.width) / 2)), y: area.y + Math.max(0, Math.round((area.height - total) / 2)) }
    const libraryBounds = saved && this.isVisible(saved.library)
      ? { ...saved.library }
      : { x: start.x, y: start.y + size.height, width: size.width, height: Math.min(LIBRARY.height, area.height - size.height) }
    // 화면보다 큰 창은 가장자리를 잡을 수 없어 화면 안에 들어오게 줄인다.
    const room = screen.getDisplayMatching(libraryBounds).workArea
    libraryBounds.width = Math.max(LIBRARY.minWidth, Math.min(libraryBounds.width, room.width))
    if (libraryBounds.height > room.height) libraryBounds.height = Math.max(LIBRARY.minHeight, Math.min(LIBRARY.height, room.y + room.height - libraryBounds.y))
    // 크기를 조절할 때와 같은 기준으로 오른쪽 끝을 플레이어에 맞춘다.
    const { width: fitted } = snapResize(libraryBounds, 'right', [{ ...start, ...size }], room)
    if (fitted >= LIBRARY.minWidth) libraryBounds.width = fitted
    if (saved?.docked) {
      Object.assign(libraryBounds, snap(libraryBounds, [{ ...start, ...size }], room, ROUNDING))
    }
    this.sizes = { player: size, library: { width: libraryBounds.width, height: libraryBounds.height } }

    const common = {
      frame: false, show: false, backgroundColor: '#23232f', fullscreenable: false,
      webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
    }
    this.player = new BrowserWindow({
      ...common, ...start, ...size, title: 'Nemogrim Music', resizable: false, maximizable: false, alwaysOnTop: this.alwaysOnTop,
    })
    // 테두리 없는 창은 처음에 요청보다 몇 픽셀 크게 만들어져 다시 맞춘다.
    this.placePlayer(start)
    this.library = new BrowserWindow({
      ...common, ...libraryBounds, title: 'Nemogrim Music - 보관함', minWidth: LIBRARY.minWidth, minHeight: LIBRARY.minHeight,
      skipTaskbar: true, minimizable: false, alwaysOnTop: this.alwaysOnTop,
    })
    this.library.setBounds(libraryBounds)
    for (const window of [this.player, this.library]) {
      window.removeMenu()
      window.webContents.setWindowOpenHandler(({ url }) => {
        if (url.startsWith('https://')) void shell.openExternal(url)
        return { action: 'deny' }
      })
      window.webContents.on('will-navigate', (event) => event.preventDefault())
    }
    this.player.webContents.on('did-finish-load', () => this.player.webContents.setZoomFactor(this.scale))
    this.player.once('ready-to-show', () => this.player.show())
    if (saved?.libraryVisible ?? true) this.library.once('ready-to-show', () => this.library.showInactive())
    this.library.on('close', (event) => {
      // 닫기는 숨기기다. 앱은 플레이어 창을 닫을 때 끝난다.
      if (this.player.isDestroyed()) return
      event.preventDefault()
      this.library.hide()
    })
    // 끌기를 시작한 순간의 창과 커서를 기억한다.
    this.library.hookWindowMessage(WM_ENTERSIZEMOVE, () => { this.resizing = this.resizeStart() })
    this.library.on('will-resize', (event, _wanted, { edge }) => this.resizeLibrary(event, edge))
    this.library.on('resized', () => {
      this.resizing = null
      this.persist()
    })
    for (const name of ['show', 'hide'] as const) this.library.on(name as 'show', () => this.emit())
    this.player.on('minimize', () => {
      this.followed = this.library.isVisible()
      this.library.hide()
    })
    this.player.on('restore', () => {
      if (this.followed) this.library.showInactive()
      this.raise(this.player)
    })
    for (const window of [this.player, this.library]) window.on('focus', () => this.raise(window))
    this.player.on('close', () => this.persist())
  }

  private followed = false

  /** 다른 앱에 가려져 있던 두 창을 함께 앞으로 꺼낸다. 겹쳐 있으면 front가 위에 온다. */
  private raise(front: BrowserWindow): void {
    const other = front === this.player ? this.library : this.player
    if (front.isDestroyed() || other.isDestroyed() || !other.isVisible() || other.isMinimized()) return
    other.moveTop()
    front.moveTop()
  }

  private playerSize(): Size {
    return { width: PLAYER.width * this.scale, height: (this.shaded ? PLAYER.shaded : PLAYER.height) * this.scale }
  }

  /** 창의 위치와, 반올림 오차가 없는 크기 */
  private rect(window: BrowserWindow): Rectangle {
    const { x, y } = window.getBounds()
    return { x, y, ...(window === this.player ? this.sizes.player : this.sizes.library) }
  }

  private placePlayer(position: { x: number; y: number }): void {
    const wanted = this.playerSize()
    this.player.setBounds({ x: position.x, y: position.y, ...wanted })
    // Windows의 최소 창 높이에 걸려 요청보다 크게 놓였을 때만 실제 크기를 따른다.
    const actual = this.player.getBounds()
    this.sizes.player = {
      width: actual.width - wanted.width > ROUNDING ? actual.width : wanted.width,
      height: actual.height - wanted.height > ROUNDING ? actual.height : wanted.height,
    }
  }

  /** 모니터 구성이 바뀌어 창이 화면 밖에 있으면 저장한 위치를 쓰지 않는다. */
  private isVisible(bounds: Rect): boolean {
    const { workArea } = screen.getDisplayMatching(bounds)
    return bounds.x < workArea.x + workArea.width - 60 && bounds.x + bounds.width > workArea.x + 60 &&
      bounds.y < workArea.y + workArea.height - 20 && bounds.y >= workArea.y - 20
  }

  get state(): WindowState {
    return { managerVisible: this.library.isVisible(), shaded: this.shaded, scale: this.scale, alwaysOnTop: this.alwaysOnTop }
  }

  private emit(): void {
    if (this.player.isDestroyed() || this.library.isDestroyed()) return
    this.changed(this.state)
    this.persist()
  }

  private persist(): void {
    const { x, y } = this.player.getBounds()
    const library = this.library.getNormalBounds()
    this.save({
      player: { x, y }, library: { x: library.x, y: library.y, ...this.sizes.library }, libraryVisible: this.library.isVisible() || (this.player.isMinimized() && this.followed),
      docked: this.docked(), shaded: this.shaded, scale: this.scale, alwaysOnTop: this.alwaysOnTop,
    })
  }

  private docked(): boolean {
    return this.library.isVisible() && !this.library.isMaximized() && isDocked(this.rect(this.player), this.rect(this.library))
  }

  private resizeStart() {
    return { cursor: screen.getCursorScreenPoint(), bounds: this.rect(this.library) }
  }

  /**
   * 끌고 있는 변만 커서를 따라가게 하고, 가까우면 플레이어나 화면 끝에 맞춘다.
   * 이벤트가 알려주는 영역에는 보이지 않는 창 테두리가 들어 있어 쓰지 않는다. 그 값을 다시 쓰면 창이 계속 커진다.
   */
  private resizeLibrary(event: { preventDefault(): void }, edge: string): void {
    this.resizing ??= this.resizeStart()
    const { cursor: from, bounds: start } = this.resizing
    const cursor = screen.getCursorScreenPoint()
    const { minWidth, minHeight } = LIBRARY
    let left = start.x
    let top = start.y
    let right = left + start.width
    let bottom = top + start.height
    if (edge.includes('left')) left = Math.min(left + cursor.x - from.x, right - minWidth)
    if (edge.includes('right')) right = Math.max(right + cursor.x - from.x, left + minWidth)
    if (edge.includes('top')) top = Math.min(top + cursor.y - from.y, bottom - minHeight)
    if (edge.includes('bottom')) bottom = Math.max(bottom + cursor.y - from.y, top + minHeight)
    const wanted = { x: left, y: top, width: right - left, height: bottom - top }
    const others = this.player.isVisible() && !this.player.isMinimized() ? [this.rect(this.player)] : []
    const snapped = snapResize(wanted, edge, others, screen.getDisplayNearestPoint(cursor).workArea)
    const bounds = snapped.width >= minWidth && snapped.height >= minHeight ? snapped : wanted
    event.preventDefault()
    this.sizes.library = { width: bounds.width, height: bounds.height }
    this.library.setBounds(bounds)
  }

  /** 제목 표시줄을 잡고 있는 동안 커서를 따라간다. 플레이어에 붙은 관리 창은 함께 움직인다. */
  dragStart(window: BrowserWindow): void {
    this.dragEnd()
    if (window.isMaximized()) return
    const follower = window === this.player && this.docked() ? this.rect(this.library) : null
    this.drag = { window, cursor: screen.getCursorScreenPoint(), bounds: this.rect(window), follower, timer: setInterval(() => this.dragMove(), 12) }
  }

  private dragMove(): void {
    const { drag } = this
    if (!drag || drag.window.isDestroyed()) return
    const cursor = screen.getCursorScreenPoint()
    const wanted = { ...drag.bounds, x: drag.bounds.x + cursor.x - drag.cursor.x, y: drag.bounds.y + cursor.y - drag.cursor.y }
    const other = drag.window === this.player ? this.library : this.player
    const others = !drag.follower && other.isVisible() ? [this.rect(other)] : []
    const position = snap(wanted, others, screen.getDisplayNearestPoint(cursor).workArea)
    const current = drag.window.getBounds()
    if (position.x === current.x && position.y === current.y) return
    // 배율이 다른 모니터로 넘어갈 때 크기가 변하지 않도록 크기도 함께 정한다.
    drag.window.setBounds({ ...position, width: drag.bounds.width, height: drag.bounds.height })
    if (drag.follower) {
      this.library.setBounds({
        ...drag.follower, x: drag.follower.x + position.x - drag.bounds.x, y: drag.follower.y + position.y - drag.bounds.y,
      })
    }
  }

  dragEnd(): void {
    if (!this.drag) return
    clearInterval(this.drag.timer)
    this.drag = null
    this.persist()
  }

  toggleLibrary(): void {
    if (this.library.isVisible()) this.library.hide()
    else {
      this.library.show()
      this.library.focus()
    }
  }

  /** 플레이어와 같은 폭으로 줄여 바로 아래에 붙인다. 아래에 자리가 없으면 위에 붙인다. */
  fitLibrary(): void {
    if (this.library.isMaximized()) this.library.unmaximize()
    const player = this.rect(this.player)
    const area = screen.getDisplayMatching(player).workArea
    const below = area.y + area.height - player.y - player.height
    const above = player.y - area.y
    const under = below >= LIBRARY.minHeight || below >= above
    const height = Math.max(LIBRARY.minHeight, Math.min(this.sizes.library.height, under ? below : above))
    this.sizes.library = { width: player.width, height }
    this.library.setBounds({ x: player.x, y: under ? player.y + player.height : player.y - height, ...this.sizes.library })
    this.persist()
  }

  /** 크기가 바뀌어도 아래나 오른쪽에 붙은 관리 창이 떨어지지 않게 함께 옮긴다. */
  private resizePlayer(): void {
    const before = this.rect(this.player)
    const docked = this.docked()
    this.placePlayer(before)
    const size = this.sizes.player
    this.player.webContents.setZoomFactor(this.scale)
    if (docked) {
      const library = this.rect(this.library)
      const x = library.x >= before.x + before.width - 2 ? library.x + size.width - before.width : library.x
      // 폭을 맞춰 둔 창은 플레이어 크기가 바뀌어도 맞춘 채로 둔다.
      const matched = Math.abs(library.x - before.x) <= 2 && Math.abs(library.width - before.width) <= 2
      const y = library.y >= before.y + before.height - 2 ? library.y + size.height - before.height : library.y
      if (matched) this.sizes.library.width = size.width
      this.library.setBounds({ x, y, ...this.sizes.library })
    }
    this.emit()
  }

  setShaded(on: boolean): void {
    this.shaded = on
    this.resizePlayer()
  }

  setScale(scale: 1 | 2): void {
    this.scale = scale === 2 ? 2 : 1
    this.resizePlayer()
  }

  setAlwaysOnTop(on: boolean): void {
    this.alwaysOnTop = on
    this.player.setAlwaysOnTop(on)
    this.library.setAlwaysOnTop(on)
    this.emit()
  }
}
