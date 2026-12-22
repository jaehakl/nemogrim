import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

export interface MenuItem {
  label: ReactNode
  run: () => void
  danger?: boolean
  disabled?: boolean
  checked?: boolean
}

export type MenuEntry = MenuItem | 'separator' | null | false

/** 지정한 위치에 뜨는 메뉴. 화면 밖으로 나가지 않게 옮긴다. */
export function Menu({ x, y, items, onClose, up }: {
  x: number
  y: number
  items: MenuEntry[]
  onClose: () => void
  up?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState({ left: x, top: y })

  useLayoutEffect(() => {
    const { width, height } = ref.current!.getBoundingClientRect()
    setPosition({
      left: Math.max(4, Math.min(x, window.innerWidth - width - 4)),
      top: Math.max(4, Math.min(up ? y - height : y, window.innerHeight - height - 4)),
    })
    ref.current!.focus()
  }, [x, y, up, items.length])

  useEffect(() => {
    const close = (event: Event) => {
      if (!ref.current?.contains(event.target as Node)) onClose()
    }
    window.addEventListener('pointerdown', close, true)
    return () => window.removeEventListener('pointerdown', close, true)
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
            role={item.checked === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={item.checked}
            className={`menu__item${item.danger ? ' menu__item--danger' : ''}`}
            onClick={() => {
              onClose()
              item.run()
            }}
          >
            {item.checked !== undefined && <span className="menu__check">{item.checked ? '✓' : ''}</span>}
            {item.label}
          </button>
        )
      })}
    </div>
  )
}

/** 버튼을 누르면 메뉴가 열린다. */
export function MenuButton({ items, children, className = 'icon-btn', label, up }: {
  items: MenuEntry[] | (() => MenuEntry[])
  children: ReactNode
  className?: string
  label: string
  up?: boolean
}) {
  const [open, setOpen] = useState<{ x: number; y: number } | null>(null)
  return (
    <>
      <button
        type="button" className={className} title={label} aria-label={label} aria-haspopup="menu" aria-expanded={Boolean(open)}
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect()
          setOpen(open ? null : { x: box.left, y: up ? box.top - 6 : box.bottom + 6 })
        }}
      >{children}</button>
      {open && (
        <Menu {...open} up={up} items={typeof items === 'function' ? items() : items} onClose={() => setOpen(null)} />
      )}
    </>
  )
}
