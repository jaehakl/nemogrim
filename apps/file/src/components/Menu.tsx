import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useCoversPreview } from '../lib/overlay'

export interface MenuItem {
  label: ReactNode
  run: () => void
  danger?: boolean
  disabled?: boolean
  /** 같은 일을 하는 단축키 */
  hint?: string
}

export type MenuEntry = MenuItem | 'separator' | null | false

/** 지정한 위치에 뜨는 메뉴. 화면 밖으로 나가지 않게 옮긴다. */
export function Menu({ x, y, items, onClose }: {
  x: number
  y: number
  items: MenuEntry[]
  onClose: () => void
}) {
  useCoversPreview()
  const ref = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState({ left: x, top: y })

  useLayoutEffect(() => {
    const { width, height } = ref.current!.getBoundingClientRect()
    setPosition({
      left: Math.max(4, Math.min(x, window.innerWidth - width - 4)),
      top: Math.max(4, Math.min(y, window.innerHeight - height - 4)),
    })
    ref.current!.focus()
  }, [x, y, items.length])

  useEffect(() => {
    const close = (event: Event) => {
      if (!ref.current?.contains(event.target as Node)) onClose()
    }
    window.addEventListener('pointerdown', close, true)
    window.addEventListener('blur', onClose)
    return () => {
      window.removeEventListener('pointerdown', close, true)
      window.removeEventListener('blur', onClose)
    }
  }, [onClose])

  return (
    <div
      ref={ref} className="menu" role="menu" tabIndex={-1} style={position}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Escape') onClose()
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
        event.preventDefault()
        const buttons = [...ref.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
        buttons.at((index + (event.key === 'ArrowDown' ? 1 : -1)) % buttons.length)?.focus()
      }}
    >
      {items.map((item, index) => {
        if (!item) return null
        if (item === 'separator') return <hr key={index} />
        return (
          <button
            key={index} type="button" disabled={item.disabled}
            role="menuitem"
            className={`menu__item${item.danger ? ' menu__item--danger' : ''}`}
            onClick={() => {
              onClose()
              item.run()
            }}
          >
            <span>{item.label}</span>{item.hint && <kbd>{item.hint}</kbd>}
          </button>
        )
      })}
    </div>
  )
}
