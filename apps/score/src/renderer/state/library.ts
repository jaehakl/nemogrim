import type { Instrument } from '@shared/instrument'
import type { OrchestraState, SongSummary } from '@shared/types'
import { api } from '../lib/api'
import { createStore } from '../lib/store'

export interface LibraryState {
  songs: SongSummary[]
  instruments: Instrument[]
  orchestra: OrchestraState
}

export const library = createStore<LibraryState>({
  songs: [], instruments: [], orchestra: { status: 'idle', phase: null, done: 0, total: 0, error: null },
})

export async function refreshSongs(): Promise<void> {
  library.set({ songs: await api.listSongs() })
}

export async function refreshInstruments(): Promise<void> {
  library.set({ instruments: await api.listInstruments() })
}
