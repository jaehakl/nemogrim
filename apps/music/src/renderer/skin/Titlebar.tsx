import type { ReactNode } from 'react'
import { api } from '../lib/api'
import { attempt } from '../state/feedback'

/** 줄무늬 제목 표시줄. 더블 클릭과 창 이동을 구분한다. */
export function Titlebar({ title, onDoubleClick, left, children }: {
  title: string
  onDoubleClick: () => void
  left?: ReactNode
  children: ReactNode
}) {
  return (
    <header
      className="titlebar"
      onDoubleClick={(event) => {
        if (!(event.target as HTMLElement).closest('button, .menu')) onDoubleClick()
      }}
      onPointerDown={(event) => {
        if (event.button !== 0 || (event.target as HTMLElement).closest('button, .menu')) return
        const element = event.currentTarget
        element.setPointerCapture(event.pointerId)
        attempt(() => api.dragWindow(true))
        element.addEventListener('lostpointercapture', () => attempt(() => api.dragWindow(false)), { once: true })
      }}
    >
      {left}
      <span className="titlebar__grip" />
      <h1>{title}</h1>
      <span className="titlebar__grip" />
      {children}
    </header>
  )
}
