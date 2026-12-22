import { useEffect, useRef } from 'react'
import type { SpectrumMode } from '@shared/types'
import { api } from '../lib/api'
import { usePreference } from '../lib/preferences'
import { attempt } from '../state/feedback'

const WIDTH = 114
const HEIGHT = 40
const NEXT: Record<SpectrumMode, SpectrumMode> = { bars: 'wave', wave: 'off', off: 'bars' }
const LABEL: Record<SpectrumMode, string> = { bars: '막대', wave: '파형', off: '꺼짐' }

/** 아래는 초록, 위로 갈수록 노랑과 빨강인 막대 색 */
function rowColor(row: number): string {
  const level = 1 - row / HEIGHT
  return level > 0.85 ? '#f04a2a' : level > 0.65 ? '#f0a92a' : level > 0.45 ? '#c8dc2c' : '#18c944'
}

export function Spectrum({ active }: { active: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [mode, setMode] = usePreference<SpectrumMode>('spectrum', 'bars')

  useEffect(() => attempt(() => api.setSpectrum(mode)), [mode])
  useEffect(() => {
    const context = canvas.current!.getContext('2d')!
    let peaks: number[] = []
    const clear = () => context.clearRect(0, 0, WIDTH, HEIGHT)
    clear()
    if (!active || mode === 'off') return
    return api.on('spectrum', (values) => {
      clear()
      if (mode === 'wave') {
        context.strokeStyle = '#d8e8dc'
        context.beginPath()
        values.forEach((value, index) => context.lineTo((index * WIDTH) / (values.length - 1), Math.round((value / 255) * (HEIGHT - 1)) + 0.5))
        context.stroke()
        return
      }
      const step = WIDTH / values.length
      peaks = values.map((value, index) => Math.max(value, (peaks[index] ?? 0) - 5))
      values.forEach((value, index) => {
        const height = Math.round((value / 255) * HEIGHT)
        const left = Math.round(index * step)
        for (let row = HEIGHT - height; row < HEIGHT; row += 1) {
          context.fillStyle = rowColor(row)
          context.fillRect(left, row, step - 1, 1)
        }
        context.fillStyle = '#9aa2b4'
        context.fillRect(left, Math.min(HEIGHT - 1, HEIGHT - Math.round((peaks[index] / 255) * HEIGHT)), step - 1, 1)
      })
    })
  }, [mode, active])

  return (
    <button type="button" className="spectrum" title={`시각화: ${LABEL[mode]} (눌러서 바꾸기)`} aria-label={`시각화 ${LABEL[mode]}`} onClick={() => setMode(NEXT[mode])}>
      <canvas ref={canvas} width={WIDTH} height={HEIGHT} />
    </button>
  )
}
