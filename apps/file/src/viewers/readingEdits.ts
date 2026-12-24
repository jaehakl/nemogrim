import { isolateHistory, redo, undo } from '@codemirror/commands'
import type { Text } from '@codemirror/state'
import { readPreference } from '../lib/preferences'
import { applyAndSave, difference, findDoc, toText, trackState } from '../state/documents'
import { prepare } from './codemirror'

/** 문서마다 보기 화면에서 이어서 고친 내용. 이 사이를 오가는 실행 취소만 저절로 저장한다. */
const chains = new Map<string, Text[]>()
const keyOf = (path: string) => path.toLowerCase()

/** 편집 화면과 실행 취소 기록을 함께 쓴다. */
const editable = (path: string) => {
  const doc = findDoc(path)
  return doc && !doc.locked ? prepare(doc.state, false, readPreference('wrap')) : null
}

/** 보기 화면에서 고친 문서를 기억하고 저장한다. */
export function applyReadingEdit(path: string, text: string): void {
  const state = editable(path)
  if (!state) return
  const next = state.update(difference(state.doc, toText(text)), { annotations: isolateHistory.of('full') }).state
  const chain = chains.get(keyOf(path)) ?? []
  // 그사이 편집기나 다른 프로그램이 고쳤으면 새로 시작한다.
  chains.set(keyOf(path), chain.some((known) => known.eq(state.doc)) ? [...chain, next.doc] : [state.doc, next.doc])
  void applyAndSave(path, next)
}

/** 되돌리거나 다시 한다. 보기 화면에서 한 일이 아니면 파일은 그대로 두고 저장하지 않은 것으로 남긴다. */
export function stepReadingEdit(path: string, direction: 'undo' | 'redo'): void {
  const state = editable(path)
  if (!state) return
  const command = direction === 'undo' ? undo : redo
  command({
    state,
    dispatch: (transaction) => {
      const next = transaction.state
      const chain = chains.get(keyOf(path)) ?? []
      const ours = [state.doc, next.doc].every((doc) => chain.some((known) => known.eq(doc)))
      if (ours) void applyAndSave(path, next)
      else trackState(path, next)
    },
  })
}
