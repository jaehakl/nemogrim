import { useEffect, useRef, type ReactNode } from 'react'
import { useCoversPreview } from '../lib/overlay'

/** 닫으면 초점을 원래 자리로 돌려준다. */
export function Modal({ label, className = '', onCancel, children }: { label: string; className?: string; onCancel: () => void; children: ReactNode }) {
  useCoversPreview()
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    const before = document.activeElement
    dialog.showModal()
    return () => {
      dialog.close()
      if (before instanceof HTMLElement) before.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      ref={ref} className={`modal ${className}`} aria-label={label}
      onCancel={(event) => {
        event.preventDefault()
        onCancel()
      }}
    >
      {children}
    </dialog>
  )
}
