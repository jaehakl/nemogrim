import type { PlayerState, Progress, WindowState } from '@shared/types'
import { api } from '../lib/api'
import { isTyping } from '../lib/keyboard'
import { createStore } from '../lib/store'
import { attempt, toast } from './feedback'

export const player = createStore<PlayerState>({
  status: 'stopped', queue: [], currentKey: null, volume: 80, shuffle: false, repeat: 'off', ad: false,
})
/** 자주 바뀌므로 나머지 상태와 나눠 둔다. */
export const progress = createStore<Progress>({ positionMs: 0, durationMs: 0 })
export const windows = createStore<WindowState>({ managerVisible: true, shaded: false, scale: 1, alwaysOnTop: false })

export const currentTrack = (state: PlayerState) => state.queue.find((item) => item.key === state.currentKey)?.track ?? null

export const REPEAT_LABEL = { off: '반복 안 함', all: '전체 반복', one: '한 곡 반복' } as const
const NEXT_REPEAT = { off: 'all', all: 'one', one: 'off' } as const

export const cycleRepeat = () => attempt(() => api.setRepeat(NEXT_REPEAT[player.get().repeat]))
export const toggleShuffle = () => attempt(() => api.setShuffle(!player.get().shuffle))

const KEYS: Record<string, () => void> = {
  KeyZ: () => attempt(api.previous),
  KeyX: () => attempt(api.play),
  KeyC: () => attempt(api.toggle),
  KeyV: () => attempt(api.stop),
  KeyB: () => attempt(api.next),
  KeyS: toggleShuffle,
  KeyR: cycleRepeat,
}

export function connectPlayer(): void {
  api.on('playerChanged', (state) => player.set(state))
  api.on('progress', (value) => progress.set(value))
  api.on('windowsChanged', (state) => windows.set(state))
  attempt(async () => {
    const [{ state, progress: value }, windowState] = await Promise.all([api.getPlayer(), api.getWindows()])
    player.set(state)
    progress.set(value)
    windows.set(windowState)
  })
  window.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.repeat) return
    if (isTyping(event.target) || document.querySelector('dialog[open]')) return
    KEYS[event.code]?.()
  })
}

/** 재생 실패 알림은 보이는 창 한 곳에서만 띄운다. */
export function connectProblems(shown: () => boolean): void {
  api.on('problem', (message) => {
    if (shown()) toast(message, { tone: 'error' })
  })
}
