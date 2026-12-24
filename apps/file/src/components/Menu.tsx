import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { FiCheck } from 'react-icons/fi'
import { useCoversPreview } from '../lib/overlay'

export interface MenuItem {
  label: ReactNode
  run: () => void
  danger?: boolean
  disabled?: boolean
  /** 켜고 끄는 항목이면 지금 켜져 있는지 */
  active?: boolean
  /** 같은 일을 하는 단축키 */
  hint?: string
}

/** 한 줄에 늘어놓고 고르는 색 */
export interface MenuColors {
  label: string
  colors: { name: string; color: string; run: () => void; active?: boolean }[]
}

export type MenuEntry = MenuItem | MenuColors | 'separator' | null | false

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
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault()
        const buttons = [...ref.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
        buttons.at((index + (event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1)) % buttons.length)?.focus()
      }}
    >
      {items.map((item, index) => {
        if (!item) return null
        if (item === 'separator') return <hr key={index} />
        if ('colors' in item) {
          return (
            <div key={index} className="menu__colors" role="group" aria-label={item.label}>
              <span>{item.label}</span>
              {item.colors.map(({ name, color, run, active }) => (
                <button
                  key={name} type="button" role="menuitemcheckbox" aria-checked={active ?? false} aria-label={`${item.label} ${name}`} title={name}
                  className="menu__color" style={{ background: color }}
                  onClick={() => {
                    onClose()
                    run()
                  }}
                />
              ))}
            </div>
          )
        }
        return (
          <button
            key={index} type="button" disabled={item.disabled}
            role={item.active === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={item.active}
            className={`menu__item${item.danger ? ' menu__item--danger' : ''}`}
            onClick={() => {
              onClose()
              item.run()
            }}
          >
            <span>{item.label}</span>{item.active && <FiCheck />}{item.hint && <kbd>{item.hint}</kbd>}
          </button>
        )
      })}
    </div>
  )
}
