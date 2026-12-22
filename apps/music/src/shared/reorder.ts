import type { Entry } from './types'

export interface Move {
  setId: string
  /** 이 항목 바로 앞으로 옮긴다. null이면 맨 뒤 */
  before: string | null
}

/** 이미 순서가 맞아 옮길 필요가 없는 가장 긴 부분(최장 증가 부분 수열)의 위치 */
function longestIncreasing(values: number[]): Set<number> {
  const tails: number[] = []
  const previous = new Array<number>(values.length).fill(-1)
  values.forEach((value, index) => {
    let low = 0
    let high = tails.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (values[tails[middle]] < value) low = middle + 1
      else high = middle
    }
    if (low > 0) previous[index] = tails[low - 1]
    tails[low] = index
  })
  const kept = new Set<number>()
  for (let index = tails.at(-1) ?? -1; index >= 0; index = previous[index]) kept.add(index)
  return kept
}

/** current를 target 순서로 바꾸는 가장 적은 이동. 두 배열은 같은 항목으로 이루어져야 한다. */
export function minimalMoves(current: string[], target: string[]): Move[] {
  const position = new Map(current.map((id, index) => [id, index]))
  if (position.size !== target.length || new Set(target).size !== target.length || target.some((id) => !position.has(id))) {
    throw new Error('순서를 바꿀 항목이 목록과 다릅니다')
  }
  const kept = longestIncreasing(target.map((id) => position.get(id)!))
  const moves: Move[] = []
  for (let index = target.length - 1; index >= 0; index -= 1) {
    if (!kept.has(index)) moves.push({ setId: target[index], before: target[index + 1] ?? null })
  }
  return moves
}

export function applyMoves(current: string[], moves: Move[]): string[] {
  const result = [...current]
  for (const { setId, before } of moves) {
    result.splice(result.indexOf(setId), 1)
    result.splice(before === null ? result.length : result.indexOf(before), 0, setId)
  }
  return result
}

/** 고른 항목들을 before 앞으로 모은 새 순서. before가 고른 항목이면 그 뒤의 첫 항목을 기준으로 한다. */
export function moveTogether(current: string[], ids: string[], before: string | null): string[] {
  const picked = new Set(ids)
  let anchor = before === null ? current.length : current.indexOf(before)
  while (anchor < current.length && picked.has(current[anchor])) anchor += 1
  const target = current[anchor] ?? null
  const rest = current.filter((id) => !picked.has(id))
  rest.splice(target === null ? rest.length : rest.indexOf(target), 0, ...current.filter((id) => picked.has(id)))
  return rest
}

/** 목록 내용을 target으로 맞추기 위해 지울 항목과 추가할 곡. 이미 있는 항목은 그대로 살린다. */
export function contentChanges(current: Entry[], target: string[]): { remove: Entry[]; add: string[] } {
  const wanted = new Map<string, number>()
  for (const id of target) wanted.set(id, (wanted.get(id) ?? 0) + 1)
  const remove: Entry[] = []
  for (const entry of current) {
    const left = wanted.get(entry.trackId) ?? 0
    if (left > 0) wanted.set(entry.trackId, left - 1)
    else remove.push(entry)
  }
  const add = target.filter((id) => {
    const left = wanted.get(id) ?? 0
    if (left > 0) wanted.set(id, left - 1)
    return left > 0
  })
  return { remove, add }
}

/** 같은 곡으로 이루어진 목록을 target 순서로 늘어놓은 setId */
export function orderFor(current: Entry[], target: string[]): string[] {
  const pool = new Map<string, string[]>()
  for (const entry of current) pool.set(entry.trackId, [...(pool.get(entry.trackId) ?? []), entry.setId])
  return target.map((id) => {
    const setId = pool.get(id)?.shift()
    if (!setId) throw new Error('순서를 바꿀 곡이 목록에 없습니다')
    return setId
  })
}
