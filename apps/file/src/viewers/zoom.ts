import { useEffect, type RefObject } from 'react'

const STEPS = [0.25, 0.33, 0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 6, 8]

export function stepZoom(current: number, direction: 1 | -1): number {
  const next = direction > 0 ? STEPS.find((step) => step > current * 1.01) : STEPS.findLast((step) => step < current * 0.99)
  return next ?? current
}

/** Ctrl+휠. React의 onWheel은 기본 동작을 막을 수 없어 직접 단다. */
export function useWheelZoom(target: RefObject<HTMLElement | null>, onZoom: (direction: 1 | -1) => void): void {
  useEffect(() => {
    const element = target.current
    if (!element) return
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return
      event.preventDefault()
      if (event.deltaY) onZoom(event.deltaY < 0 ? 1 : -1)
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [target, onZoom])
}
