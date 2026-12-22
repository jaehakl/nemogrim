import { createStore } from '../lib/store'

/** 화면 조정. 영상을 바꾸면 처음 상태로 돌아간다. */
export interface ViewState {
  rotation: 0 | 90 | 180 | 270
  flipX: boolean
  zoom: number
  aspect: 'auto' | '16/9' | '4/3' | '21/9' | 'cover'
}

export const DEFAULT_VIEW: ViewState = { rotation: 0, flipX: false, zoom: 1, aspect: 'auto' }
export const view = createStore<ViewState>(DEFAULT_VIEW)
export const isDefaultView = (state: ViewState) =>
  !state.rotation && !state.flipX && state.zoom === 1 && state.aspect === 'auto'
