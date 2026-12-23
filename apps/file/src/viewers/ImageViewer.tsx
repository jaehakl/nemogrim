import { useCallback, useEffect, useRef, useState } from 'react'
import { fileUrl } from '../lib/api'
import { setStatus, useViewerCommands } from '../state/preview'
import type { ViewerProps } from './registry'
import { stepZoom, useWheelZoom } from './zoom'

export default function ImageViewer({ file, onFail }: ViewerProps) {
  const scroller = useRef<HTMLDivElement>(null)
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null)
  const [box, setBox] = useState({ w: 1, h: 1 })
  const [zoom, setZoom] = useState<number | null>(null)

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setBox({ w: entry!.contentRect.width, h: entry!.contentRect.height }))
    observer.observe(scroller.current!)
    return () => observer.disconnect()
  }, [])

  // 작은 그림은 키우지 않고 원래 크기로 보여준다.
  const fit = natural ? Math.min(1, (box.w - 24) / natural.w, (box.h - 24) / natural.h) : 1
  const scale = zoom ?? Math.max(fit, 0.01)
  useEffect(() => {
    if (natural) setStatus(`${natural.w} × ${natural.h} · ${Math.round(scale * 100)}%`)
  }, [natural, scale])

  const change = useCallback((step: 1 | -1 | 0) => setZoom((now) => (step === 0 ? null : stepZoom(now ?? fit, step))), [fit])
  useWheelZoom(scroller, change)
  useViewerCommands({ zoom: change })

  return (
    <div className="viewer">
      <div
        ref={scroller} className="viewer__scroll image" tabIndex={0} aria-label="이미지"
        onDoubleClick={() => setZoom(zoom === null && fit < 1 ? 1 : null)}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          const element = event.currentTarget
          const { scrollLeft, scrollTop } = element
          const { clientX, clientY } = event
          const move = (moved: PointerEvent) => element.scrollTo(scrollLeft - moved.clientX + clientX, scrollTop - moved.clientY + clientY)
          element.setPointerCapture(event.pointerId)
          element.addEventListener('pointermove', move)
          element.addEventListener('lostpointercapture', () => element.removeEventListener('pointermove', move), { once: true })
        }}
      >
        <img
          src={fileUrl(file)} alt={file.name} draggable={false}
          style={natural ? { width: natural.w * scale, height: natural.h * scale } : { visibility: 'hidden' }}
          onLoad={({ currentTarget: image }) => setNatural({ w: image.naturalWidth || 300, h: image.naturalHeight || 150 })}
          onError={() => onFail('이 이미지를 표시할 수 없습니다')}
        />
      </div>
    </div>
  )
}
