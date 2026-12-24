import { PPQ } from '@shared/song'
import { readPreference, writePreference } from '../lib/preferences'
import { createStore } from '../lib/store'

export type Tool = 'select' | 'draw'

export interface ViewState {
  tab: 'roll' | 'score'
  tool: Tool
  /** 눈금 간격(틱) */
  grid: number
  snap: boolean
  /** 1틱의 폭(px) */
  zoomX: number
  /** 반음 하나의 높이(px) */
  zoomY: number
  ghosts: boolean
  follow: boolean
  /** 피아노 롤이 보여 줄 곳. 처리하면 null로 되돌린다. */
  reveal: { tick: number; pitch: number } | null
  dialog: 'instruments' | 'transcribe' | 'export' | 'quantize' | null
}

type Saved = Pick<ViewState, 'tool' | 'grid' | 'snap' | 'zoomX' | 'zoomY' | 'ghosts' | 'follow'>
const DEFAULTS: Saved = { tool: 'draw', grid: PPQ / 4, snap: true, zoomX: 0.1, zoomY: 14, ghosts: true, follow: true }

export const view = createStore<ViewState>({ tab: 'roll', reveal: null, dialog: null, ...DEFAULTS, ...readPreference<Partial<Saved>>('view', {}) })

view.subscribe(() => {
  const { tool, grid, snap, zoomX, zoomY, ghosts, follow } = view.get()
  writePreference('view', { tool, grid, snap, zoomX, zoomY, ghosts, follow } satisfies Saved)
})

/** 트랙 순서대로 돌려 쓰는 색 */
const COLORS = ['#e5a00d', '#5aa9ff', '#3ccf91', '#f0707c', '#b78cff', '#38c7d6', '#f08a4b', '#c6d14a', '#ea7fc0', '#8fa3c4']
export const trackColor = (index: number) => COLORS[index % COLORS.length]
