/** 두 영역 사이를 끌어 크기를 바꾸는 막대 */
export function Splitter({ axis, value, min, max, reverse, onChange, label }: {
  axis: 'x' | 'y'
  value: number
  min: number
  max: () => number
  reverse?: boolean
  onChange: (value: number) => void
  label: string
}) {
  const limit = (next: number) => Math.round(Math.min(Math.max(next, min), max()))
  return (
    <div
      className={`splitter splitter--${axis}`} role="separator" tabIndex={0} aria-label={label}
      aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'} aria-valuenow={value}
      onPointerDown={(event) => {
        event.preventDefault()
        const element = event.currentTarget
        element.setPointerCapture(event.pointerId)
        const start = axis === 'x' ? event.clientX : event.clientY
        const move = (moved: PointerEvent) => {
          const delta = (axis === 'x' ? moved.clientX : moved.clientY) - start
          onChange(limit(value + (reverse ? -delta : delta)))
        }
        element.addEventListener('pointermove', move)
        element.addEventListener('lostpointercapture', () => element.removeEventListener('pointermove', move), { once: true })
      }}
    />
  )
}
