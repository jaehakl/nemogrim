import { useState } from 'react'
import { Link } from 'react-router-dom'
import { LuArrowLeft } from 'react-icons/lu'
import type { Story, Turn } from '../api/types'
import { Reader } from '../components/Reader'
import { imageUrl } from '../lib/story'

export function ReplayView({ story, turns }: { story: Story; turns: Turn[] }) {
  const [{ index, startAtEnd }, jump] = useState({ index: 0, startAtEnd: false })
  const [speed, change] = useState(1)
  const turn = turns[index]
  const exit = (
    <Link className="button ghost" to={'/stories/' + story.id}>
      <LuArrowLeft />
      플레이 모드로 돌아가기
    </Link>
  )
  if (!turn)
    return (
      <main className="center">
        <p>아직 감상할 장면이 없습니다.</p>
        {exit}
      </main>
    )
  return (
    <Reader
      beats={turn.beats}
      src={imageUrl(turn)}
      playback={{
        previous: index > 0 ? () => jump({ index: index - 1, startAtEnd: true }) : undefined,
        next: index < turns.length - 1 ? () => jump({ index: index + 1, startAtEnd: false }) : undefined,
        speed,
        startAtEnd,
      }}
      top={
        <header className="top row wrap">
          {exit}
          <span className="push">턴 #{turn.turn_index}</span>
          <input
            type="range"
            aria-label="턴 이동"
            min={1}
            max={turns.length}
            value={index + 1}
            onChange={(e) => jump({ index: Number(e.target.value) - 1, startAtEnd: false })}
          />
          <select aria-label="자동 진행 속도" value={speed} onChange={(e) => change(Number(e.target.value))}>
            <option value={0.65}>느리게</option>
            <option value={1}>보통</option>
            <option value={1.6}>빠르게</option>
          </select>
        </header>
      }
    />
  )
}
