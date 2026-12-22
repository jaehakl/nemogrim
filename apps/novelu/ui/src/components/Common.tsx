import { useEffect, useRef, type ReactNode } from 'react'
import { LuX } from 'react-icons/lu'

interface PanelProps {
  title: string
  children: ReactNode
  onClose: () => void
  drawer?: boolean
  wide?: boolean
  shortcut?: string
  footer?: ReactNode
}

export function Panel({ title, children, onClose, drawer, wide, shortcut, footer }: PanelProps) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])

  return (
    <dialog
      ref={ref}
      className={drawer ? 'drawer' : wide ? 'wide' : ''}
      aria-label={title}
      onClick={(event) => {
        if (event.target === ref.current) onClose()
      }}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.nativeEvent.isComposing) return
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          onClose()
          return
        }
        if (event.ctrlKey || event.metaKey || event.altKey) return
        if (shortcut && event.key.toLowerCase() === shortcut && !isEditing(event.target)) {
          event.preventDefault()
          event.stopPropagation()
          onClose()
        }
      }}
    >
      <div className="panel">
        <header className="row">
          <h2>{title}</h2>
          <button aria-label="닫기" className="icon push" onClick={onClose}>
            <LuX />
          </button>
        </header>
        <div className="panel-content stack">{children}</div>
        {footer && <footer className="row wrap">{footer}</footer>}
      </div>
    </dialog>
  )
}

function isEditing(target: EventTarget | null) {
  return target instanceof HTMLElement && !!target.closest('input, textarea, select, [contenteditable]')
}

export function Notice({ error }: { error?: Error | string | null }) {
  if (!error) return null
  return (
    <p role="alert" className="error">
      {typeof error === 'string'
        ? error
        : error instanceof TypeError
          ? '서버 연결을 확인해 주세요.'
          : error.message}
    </p>
  )
}

interface FieldProps {
  label: string
  value: string
  onChange: (value: string) => void
  rows?: number
  placeholder?: string
  extra?: ReactNode
}

export function Field({ label, value, onChange, rows, placeholder, extra }: FieldProps) {
  const props = { 'aria-label': label, value, placeholder }
  return (
    <div className="field">
      <div className="row wrap">
        {label}
        {extra}
      </div>
      {rows ? (
        <textarea {...props} rows={rows} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input {...props} onChange={(e) => onChange(e.target.value)} />
      )}
    </div>
  )
}
