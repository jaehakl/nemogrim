import { useEffect, useRef, useState } from 'react'
import type { Instrument, Region } from '@shared/instrument'
import { findLoop } from '@shared/pitch'
import { clamp } from '@shared/song'
import { readWav, toMono } from '@shared/wav'
import { api } from '../lib/api'
import { attempt, toast } from '../state/feedback'

const HEIGHT = 96
const SHORTEST = 0.02

/** 파형 위에서 길게 이어 낼 구간을 정한다. */
export function LoopEditor({ instrument, region, onChange }: { instrument: Instrument; region: Region; onChange: (loop: Region['loop']) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [sound, setSound] = useState<{ samples: Float32Array; rate: number } | null>(null)
  const [draft, setDraft] = useState<Region['loop']>(null)
  const drag = useRef<'start' | 'end' | null>(null)
  const loop = draft ?? region.loop
  const seconds = sound ? sound.samples.length / sound.rate : 0

  useEffect(() => {
    let alive = true
    attempt(async () => {
      const pcm = readWav(await api.readSample(instrument.folder, region.file))
      if (alive) setSound({ samples: toMono(pcm), rate: pcm.rate })
    })
    return () => { alive = false }
  }, [instrument.folder, region.file])

  useEffect(() => {
    const element = canvas.current!
    const width = element.clientWidth
    const ratio = window.devicePixelRatio
    element.width = width * ratio
    element.height = HEIGHT * ratio
    const context = element.getContext('2d')!
    context.scale(ratio, ratio)
    if (!sound) return
    const { samples, rate } = sound
    const peak = samples.reduce((most, value) => Math.max(most, Math.abs(value)), 0.001)
    const step = samples.length / width
    context.fillStyle = '#5aa9ff'
    for (let x = 0; x < width; x += 1) {
      let low = 0
      let high = 0
      for (let index = Math.floor(x * step); index < (x + 1) * step; index += 1) {
        low = Math.min(low, samples[index] ?? 0)
        high = Math.max(high, samples[index] ?? 0)
      }
      const top = HEIGHT / 2 - (high / peak) * (HEIGHT / 2 - 4)
      context.fillRect(x, top, 1, Math.max(1, ((high - low) / peak) * (HEIGHT / 2 - 4)))
    }
    if (!loop) return
    const place = (time: number) => (time * rate) / step
    context.fillStyle = 'rgba(229,160,13,0.18)'
    context.fillRect(place(loop.start), 0, place(loop.end) - place(loop.start), HEIGHT)
    context.fillStyle = '#e5a00d'
    context.fillRect(place(loop.start) - 1, 0, 2, HEIGHT)
    context.fillRect(place(loop.end) - 1, 0, 2, HEIGHT)
  }, [sound, loop])

  const timeAt = (event: React.PointerEvent) => {
    const box = canvas.current!.getBoundingClientRect()
    return clamp((event.clientX - box.left) / box.width, 0, 1) * seconds
  }
  return (
    <div className="loop">
      <canvas
        ref={canvas} style={{ height: HEIGHT }} aria-label="샘플 파형과 반복 구간"
        onPointerDown={(event) => {
          if (!loop) return
          event.currentTarget.setPointerCapture(event.pointerId)
          const time = timeAt(event)
          drag.current = Math.abs(time - loop.start) < Math.abs(time - loop.end) ? 'start' : 'end'
          setDraft(drag.current === 'start' ? { ...loop, start: Math.min(time, loop.end - SHORTEST) } : { ...loop, end: Math.max(time, loop.start + SHORTEST) })
        }}
        onPointerMove={(event) => {
          if (!drag.current || !loop) return
          const time = timeAt(event)
          setDraft(drag.current === 'start' ? { ...loop, start: Math.min(time, loop.end - SHORTEST) } : { ...loop, end: Math.max(time, loop.start + SHORTEST) })
        }}
        onPointerUp={() => {
          drag.current = null
          if (draft) onChange(draft)
          setDraft(null)
        }}
      />
      <div className="button-row">
        <button
          type="button" className="btn btn--small" disabled={!sound}
          onClick={() => {
            const found = findLoop(sound!.samples, sound!.rate)
            if (found) onChange(found)
            else toast('고르게 이어지는 부분이 없습니다. 점점 작아지는 소리는 반복하지 않는 편이 자연스럽습니다.')
          }}
        >반복 구간 자동 찾기</button>
        {loop
          ? <button type="button" className="btn btn--small" onClick={() => onChange(null)}>반복 끄기</button>
          : <button type="button" className="btn btn--small" disabled={!sound} onClick={() => onChange({ start: seconds * 0.4, end: seconds * 0.8 })}>직접 정하기</button>}
        <span className="muted">{loop ? `${loop.start.toFixed(2)}초 ~ ${loop.end.toFixed(2)}초를 되풀이합니다. 양 끝을 끌어 옮기세요.` : '긴 음은 샘플이 끝나면 멈춥니다.'}</span>
      </div>
    </div>
  )
}
