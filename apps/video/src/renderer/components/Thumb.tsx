import { useState } from 'react'
import { FiFilm, FiMusic } from 'react-icons/fi'
import type { Video } from '@shared/types'
import { thumbUrl } from '../lib/api'

export function Thumb({ source, width }: { source: { video: Video; timeMs: number } | null; width: 160 | 320 }) {
  const url = source && !source.video.missing ? thumbUrl(source.video, source.timeMs, width) : null
  const [failed, setFailed] = useState<string | null>(null)
  if (!url || failed === url) {
    return <span className="thumb thumb--empty">{source?.video.kind === 'audio' ? <FiMusic /> : <FiFilm />}</span>
  }
  return (
    <span className="thumb">
      <img src={url} alt="" loading="lazy" draggable={false} onError={() => setFailed(url)} />
    </span>
  )
}
