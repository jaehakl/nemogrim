import { useRef, type PointerEvent } from 'react'

/** 같은 부모 안에서 끌어 순서를 바꾼다. 요소마다 data-index가 있어야 한다. */
export function useReorder(axis: 'x' | 'y', onMove: (from: number, to: number) => void) {
  const dragged = useRef(false)
  return {
    /** 끌고 난 뒤의 클릭은 고르는 것이 아니다. */
    wasDragged: () => dragged.current,
    onPointerDown: (event: PointerEvent<HTMLElement>, index: number) => {
      dragged.current = false
      if (event.button !== 0) return
      const parent = event.currentTarget.parentElement!
      const start = axis === 'x' ? event.clientX : event.clientY
      let from = index
      const move = (moved: globalThis.PointerEvent) => {
        if (!(moved.buttons & 1)) return stop()
        const at = axis === 'x' ? moved.clientX : moved.clientY
        if (!dragged.current && Math.abs(at - start) < 6) return
        dragged.current = true
        for (const item of parent.querySelectorAll<HTMLElement>(':scope > [data-index]')) {
          const to = Number(item.dataset.index)
          const box = item.getBoundingClientRect()
          const middle = axis === 'x' ? box.left + box.width / 2 : box.top + Math.min(box.height, 28) / 2
          if ((to < from && at < middle) || (to > from && at > middle)) {
            onMove(from, to)
            from = to
            break
          }
        }
      }
      const stop = () => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', stop)
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', stop)
    },
  }
}
