import { useState, type CSSProperties } from 'react'

/** 파인 홈과 손잡이로 된 막대. live가 아니면 손을 뗄 때 한 번만 알린다. */
export function Slider({ value, max, label, text, disabled, live, step, className = '', onChange, onDrag }: {
  value: number
  max: number
  label: string
  text: string
  disabled?: boolean
  live?: boolean
  step: number
  className?: string
  onChange: (value: number) => void
  /** 끌고 있는 값. 놓으면 null */
  onDrag?: (value: number | null) => void
}) {
  const [draft, setDraft] = useState<number | null>(null)
  const shown = Math.min(draft ?? value, max)
  const commit = () => {
    if (draft === null) return
    if (!live) onChange(draft)
    setDraft(null)
    onDrag?.(null)
  }
  return (
    <input
      type="range" className={`slider ${className}`} min={0} max={max || 1} step="any" value={max ? shown : 0} disabled={disabled}
      aria-label={label} aria-valuetext={text} title={label}
      style={{ '--fill': `${max ? (shown / max) * 100 : 0}%` } as CSSProperties}
      onChange={(event) => {
        const next = Number(event.target.value)
        setDraft(next)
        onDrag?.(next)
        if (live) onChange(next)
      }}
      onPointerUp={commit} onBlur={commit}
      onWheel={(event) => onChange(Math.max(0, Math.min(max, value - Math.sign(event.deltaY) * step)))}
      onKeyDown={(event) => {
        const direction = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key]
        if (!direction) return
        event.preventDefault()
        onChange(Math.max(0, Math.min(max, value + direction * step)))
      }}
    />
  )
}
