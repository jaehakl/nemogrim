import { useCallback, useState } from 'react'

export function readPreference<T>(key: string, fallback: T): T {
  try {
    const saved = localStorage.getItem(`video.${key}`)
    return saved === null ? fallback : (JSON.parse(saved) as T)
  } catch {
    return fallback
  }
}

export function writePreference(key: string, value: unknown): void {
  localStorage.setItem(`video.${key}`, JSON.stringify(value))
}

/** 다음 실행에도 유지되는 화면 설정 */
export function usePreference<T>(key: string, fallback: T): [T, (value: T) => void] {
  const [value, setValue] = useState(() => readPreference(key, fallback))
  const update = useCallback((next: T) => {
    setValue(next)
    writePreference(key, next)
  }, [key])
  return [value, update]
}
