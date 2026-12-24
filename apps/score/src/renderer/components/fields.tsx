import { useState } from 'react'
import { GM_FAMILIES, GM_NAMES } from '@shared/gm'
import { clamp } from '@shared/song'

/** Enter나 다른 곳을 누를 때만 값을 넘기는 입력칸. 잘못된 값이면 되돌린다. */
export function CommitField<T>({ value, format, parse, onCommit, label, className = '' }: {
  value: T
  format: (value: T) => string
  parse: (text: string) => T | null
  onCommit: (value: T) => void
  label: string
  className?: string
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const finish = () => {
    if (draft === null) return
    const next = parse(draft)
    setDraft(null)
    if (next !== null && next !== value) onCommit(next)
  }
  return (
    <input
      className={`field ${className}`} aria-label={label} title={label} value={draft ?? format(value)} spellCheck={false}
      aria-invalid={draft !== null && parse(draft) === null}
      onFocus={(event) => event.target.select()} onChange={(event) => setDraft(event.target.value)} onBlur={finish}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key !== 'Escape' || draft === null) return
        event.preventDefault()
        event.stopPropagation()
        setDraft(null)
      }}
    />
  )
}

export function NumberField({ value, min, max, digits = 0, unit = '', onCommit, label, className = '' }: {
  value: number
  min: number
  max: number
  digits?: number
  unit?: string
  onCommit: (value: number) => void
  label: string
  className?: string
}) {
  return (
    <CommitField
      value={value} label={label} className={`field--number ${className}`} onCommit={onCommit}
      format={(item) => `${Number(item.toFixed(digits))}${unit}`}
      parse={(text) => {
        const number = Number(text.replace(unit, '').replace(',', '.').trim())
        return text.trim() && Number.isFinite(number) ? clamp(Number(number.toFixed(digits)), min, max) : null
      }}
    />
  )
}

export function ProgramSelect({ value, onChange, label = '음색' }: { value: number; onChange: (program: number) => void; label?: string }) {
  return (
    <select className="field" aria-label={label} value={value} onChange={(event) => onChange(Number(event.target.value))}>
      {GM_FAMILIES.map((family, index) => (
        <optgroup key={family} label={family}>
          {GM_NAMES.slice(index * 8, index * 8 + 8).map((name, offset) => (
            <option key={name} value={index * 8 + offset}>{index * 8 + offset + 1}. {name}</option>
          ))}
        </optgroup>
      ))}
    </select>
  )
}

export function Progress({ done, total, label }: { done: number; total: number; label: string }) {
  const ratio = total ? clamp(done / total, 0, 1) : null
  return (
    <div className={`progress${ratio === null ? ' progress--busy' : ''}`} role="progressbar" aria-label={label} aria-valuenow={ratio === null ? undefined : Math.round(ratio * 100)}>
      <span style={{ width: ratio === null ? '30%' : `${ratio * 100}%` }} />
    </div>
  )
}
