import { useEffect } from 'react'
import { api } from './api'

let covers = 0

/** 메뉴나 대화상자가 떠 있는 동안 Office 미리보기를 숨긴다. 그 창은 늘 웹 화면보다 위에 놓인다. */
export function useCoversPreview(): void {
  useEffect(() => {
    covers += 1
    if (covers === 1) void api.nativeVisible(false)
    return () => {
      covers -= 1
      if (covers === 0) void api.nativeVisible(true)
    }
  }, [])
}
