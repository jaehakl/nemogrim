import { listen } from '@tauri-apps/api/event'
import { api, type DragEvent, type Spot } from '../lib/api'
import { addFavorites } from './favorites'
import { dropFiles } from './files'
import { activateTab } from './tabs'
import { activeTab } from './workspace'

/** 끄는 동안 이 탭 위에 머물면 그 탭을 연다. */
const TAB_DELAY = 600

let highlighted: Element | null = null
let folders = false
let sent = ''
let hoverTab: { id: number; timer: ReturnType<typeof setTimeout> } | null = null

function clear(): void {
  highlighted?.removeAttribute('data-over')
  highlighted = null
  sent = ''
  if (hoverTab) clearTimeout(hoverTab.timer)
  hoverTab = null
}

/** 놓을 수 있는 곳은 요소에 data-drop(폴더 경로)이나 data-pin(즐겨찾기)으로 적혀 있다. */
function spotAt(x: number, y: number): { spot: Spot | null; element: Element | null } {
  const ratio = window.devicePixelRatio
  const element = document.elementFromPoint(x / ratio, y / ratio)?.closest('[data-drop], [data-pin]') ?? null
  if (element?.hasAttribute('data-pin')) return { spot: folders ? { kind: 'pin' } : null, element: folders ? element : null }
  const path = element?.getAttribute('data-drop')
  return path ? { spot: { kind: 'folder', path }, element } : { spot: null, element: null }
}

function over(x: number, y: number): void {
  const { spot, element } = spotAt(x, y)
  if (element !== highlighted) {
    highlighted?.removeAttribute('data-over')
    element?.setAttribute('data-over', '')
    highlighted = element
  }
  const next = JSON.stringify(spot)
  if (next !== sent) {
    sent = next
    void api.dragHover(spot)
  }
  const ratio = window.devicePixelRatio
  const tab = Number(document.elementFromPoint(x / ratio, y / ratio)?.closest('[data-tab]')?.getAttribute('data-tab') ?? 0)
  if (tab !== (hoverTab?.id ?? 0)) {
    if (hoverTab) clearTimeout(hoverTab.timer)
    hoverTab = tab ? { id: tab, timer: setTimeout(() => activateTab(tab), TAB_DELAY) } : null
  }
}

export function installDrops(): () => void {
  const stop = listen<DragEvent>('drag', ({ payload }) => {
    if (payload.phase === 'enter') folders = payload.folders
    else if (payload.phase === 'over') over(payload.x, payload.y)
    else if (payload.phase === 'leave') clear()
    else {
      const { spot } = spotAt(payload.x, payload.y)
      clear()
      if (spot?.kind === 'pin') addFavorites(payload.paths)
      else if (spot) void dropFiles(payload.paths, spot.path, payload.mode)
    }
  })
  void api.acceptDrops()
  return () => void stop.then((unlisten) => unlisten())
}

/** 누른 채로 조금 움직이면 끌기를 시작한다. */
export function watchDrag(event: React.PointerEvent, paths: () => string[]): void {
  if (event.button !== 0) return
  const { clientX, clientY } = event
  const stop = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', stop)
  }
  const move = (moved: PointerEvent) => {
    if (!(moved.buttons & 1)) return stop()
    if (Math.hypot(moved.clientX - clientX, moved.clientY - clientY) < 6) return
    stop()
    const dragged = paths()
    // 내 PC의 드라이브는 끌지 않는다.
    if (dragged.length && activeTab().path) void api.startDrag(dragged).catch(() => undefined)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', stop)
}
