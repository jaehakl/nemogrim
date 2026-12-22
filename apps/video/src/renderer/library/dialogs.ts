import type { Favorite } from '@shared/types'
import { createStore } from '../lib/store'

export type FavoriteDraft = Omit<Favorite, 'id' | 'createdAt'> & { id: number | null }

/** 여러 화면에서 여는 대화상자의 상태 */
export const dialogs = createStore<{ favorite: FavoriteDraft | null; exportEditId: number | null; renaming: string | null }>({
  favorite: null, exportEditId: null, renaming: null,
})
