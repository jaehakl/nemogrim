import { useEffect, useRef, useState } from 'react'
import { api, errorText, type Rect } from '../lib/api'
import type { ViewerProps } from './registry'

/** 네이티브 창은 물리 픽셀로 놓는다. */
function rectOf(element: HTMLElement): Rect {
  const box = element.getBoundingClientRect()
  const ratio = window.devicePixelRatio
  return { x: Math.round(box.x * ratio), y: Math.round(box.y * ratio), w: Math.round(box.width * ratio), h: Math.round(box.height * ratio) }
}

/** Word, Excel, PowerPoint 등이 그리는 창이 놓일 자리. 실제 내용은 Rust 쪽 자식 프로세스가 그린다. */
export default function NativeViewer({ file, onFail }: ViewerProps) {
  const slot = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState(false)

  useEffect(() => {
    let live = true
    const element = slot.current!
    // 방향키로 빠르게 지나가는 파일마다 Office를 부르지 않도록 잠깐 기다린다.
    const timer = setTimeout(() => {
      api.nativeShow(file.path, rectOf(element)).then(() => live && setShown(true), (error) => live && onFail(errorText(error)))
    }, 180)
    const observer = new ResizeObserver(() => void api.nativeRect(rectOf(element)))
    observer.observe(element)
    const move = () => void api.nativeRect(rectOf(element))
    window.addEventListener('resize', move)
    return () => {
      live = false
      clearTimeout(timer)
      observer.disconnect()
      window.removeEventListener('resize', move)
      void api.nativeHide()
    }
  }, [file, onFail])

  return (
    <div className="viewer">
      <div ref={slot} className="native">
        {!shown && <div className="loading"><div className="spinner" /><p className="muted">설치된 프로그램으로 여는 중…</p></div>}
      </div>
    </div>
  )
}
