import { useState } from 'react'
import { formatTimestamp, parseTimestamp } from '@shared/format'
import { clamp } from '@shared/timeline'

/** 입력을 마치면(Enter 또는 포커스 이동) 저장하는 글 상자. 부모가 key로 항목을 구분해야 한다. */
export function SavedText({ value, onSave, label, multiline, placeholder, required }: {
  value: string
  onSave: (value: string) => void
  label: string
  multiline?: boolean
  placeholder?: string
  required?: boolean
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const props = {
    value: draft ?? value,
    placeholder,
    'aria-label': label,
    onChange: (event: { target: { value: string } }) => setDraft(event.target.value),
    onBlur: () => {
      if (draft !== null && draft !== value && (!required || draft.trim())) onSave(required ? draft.trim() : draft)
      setDraft(null)
    },
  }
  if (multiline) return <textarea className="field" rows={3} {...props} />
  return (
    <input
      className="field" {...props}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key === 'Escape') {
          setDraft(null)
          event.currentTarget.value = value
          event.currentTarget.blur()
        }
      }}
    />
  )
}

/** `1:23.5`처럼 시각을 직접 쓰는 칸 */
export function TimeField({ valueMs, minMs, maxMs, onCommit, label }: {
  valueMs: number
  minMs: number
  maxMs: number
  onCommit: (valueMs: number) => void
  label: string
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const invalid = draft !== null && parseTimestamp(draft) === null
  return (
    <input
      className="field field--time" aria-label={label} aria-invalid={invalid} value={draft ?? formatTimestamp(valueMs)}
      onChange={(event) => setDraft(event.target.value)}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={() => {
        const parsed = draft === null ? null : parseTimestamp(draft)
        if (parsed !== null && parsed !== Math.round(valueMs)) onCommit(clamp(parsed, minMs, maxMs))
        setDraft(null)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
      }}
    />
  )
}
