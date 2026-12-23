import type { Rectangle } from 'electron'
import type { WindowState } from '@shared/types'

export const PLAYER = { width: 420, height: 168, shaded: 32 }
const DEFAULT_LIBRARY_HEIGHT = 640
const MIN_LIBRARY_HEIGHT = 380

type Size = Pick<Rectangle, 'width' | 'height'>
type Position = Pick<Rectangle, 'x' | 'y'>

export interface SavedWindow extends WindowState {
  position: Position
  library: Size
  maximized: boolean
}

/** 이전 두 창 버전의 windows 설정. 보관함의 위치와 도킹 여부는 더 이상 필요 없다. */
interface LegacyWindows {
  player: Position
  library: Rectangle
  libraryVisible: boolean
  shaded: boolean
  scale: 1 | 2
  alwaysOnTop: boolean
}

export type WindowSettings = SavedWindow | LegacyWindows

export function restoreWindow(saved: WindowSettings | null, area: Rectangle): SavedWindow {
  if (saved && 'position' in saved) return saved
  return {
    position: saved?.player ?? {
      x: area.x + Math.round((area.width - PLAYER.width) / 2),
      y: area.y + Math.max(0, Math.round((area.height - PLAYER.height - DEFAULT_LIBRARY_HEIGHT) / 2)),
    },
    library: { width: saved?.library.width ?? PLAYER.width, height: saved?.library.height ?? DEFAULT_LIBRARY_HEIGHT },
    managerVisible: saved?.libraryVisible ?? true,
    shaded: saved?.shaded ?? false,
    scale: saved?.scale ?? 1,
    alwaysOnTop: saved?.alwaysOnTop ?? false,
    maximized: false,
  }
}

/** 보관함 크기는 플레이어 배율이나 한 줄 접기에 관계없이 별도로 기억한다. */
export function windowLayout(saved: SavedWindow, area: Rectangle) {
  const { position, library, managerVisible, shaded, scale } = saved
  const expanded = managerVisible && !shaded
  const playerHeight = (shaded ? PLAYER.shaded : PLAYER.height) * scale
  const minWidth = Math.min(area.width, PLAYER.width * scale)
  const minHeight = Math.min(area.height, playerHeight + (expanded ? MIN_LIBRARY_HEIGHT : 0))
  const width = expanded ? Math.min(area.width, Math.max(minWidth, library.width)) : minWidth
  const height = expanded ? Math.min(area.height, playerHeight + Math.max(MIN_LIBRARY_HEIGHT, library.height)) : minHeight
  const x = Math.max(area.x, Math.min(position.x, area.x + area.width - width))
  const y = Math.max(area.y, Math.min(position.y, area.y + area.height - height))
  return { expanded, minWidth, minHeight, bounds: { x, y, width, height } }
}
