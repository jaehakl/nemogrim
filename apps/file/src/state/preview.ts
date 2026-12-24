import { useEffect, useRef } from 'react'
import { createStore } from '../lib/store'

/** 지금 보이는 뷰어가 받을 수 있는 동작. 단축키와 도구 막대가 부른다. */
export interface ViewerCommands {
  search?: () => void
  next?: () => void
  previous?: () => void
  /** 1은 확대, -1은 축소, 0은 처음 크기 */
  zoom?: (step: 1 | -1 | 0) => void
  /** 고칠 수 있는 문서에만 있다. */
  save?: () => void
  /** 글자를 치지 않는 화면에서 고친 것을 되돌린다. 편집기는 스스로 한다. */
  undo?: () => void
  redo?: () => void
}

interface PreviewState {
  commands: ViewerCommands
  status: string
  /** 미리보는 파일 */
  shown: string | null
  /** 파일을 옮기거나 지우는 동안 뷰어를 치운다. */
  released: boolean
}

export const preview = createStore<PreviewState>({ commands: {}, status: '', shown: null, released: false })

/** 뷰어가 보이는 동안만 명령을 등록한다. 매번 최신 함수를 부른다. */
export function useViewerCommands(commands: ViewerCommands): void {
  const latest = useRef(commands)
  useEffect(() => {
    latest.current = commands
  })
  const names = Object.keys(commands).join()
  useEffect(() => {
    const registered: ViewerCommands = {}
    for (const name of names.split(',') as (keyof ViewerCommands)[]) {
      registered[name] = ((step: 0) => latest.current[name]?.(step)) as never
    }
    preview.set({ commands: registered })
    return () => {
      if (preview.get().commands === registered) preview.set({ commands: {}, status: '' })
    }
  }, [names])
}

export const setStatus = (status: string) => preview.set({ status })
