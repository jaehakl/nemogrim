import { useLayoutEffect, useRef, useState } from 'react'
import { formatSpan } from '@shared/format'
import type { Stats } from '@shared/types'

interface Tip {
  x: number
  y: number
  value: string
  label: string
}

const Tooltip = ({ tip }: { tip: Tip | null }) => (tip
  ? <div className="tip" style={{ left: tip.x, top: tip.y }}><strong>{tip.value}</strong><span>{tip.label}</span></div>
  : null)

/** 1, 2, 5 단위로 올린 눈금 간격 */
function niceStep(max: number): number {
  const rough = Math.max(1, max / 3)
  const power = 10 ** Math.floor(Math.log10(rough))
  return [1, 2, 5, 10].map((unit) => unit * power).find((step) => step >= rough)!
}

const HEIGHT = 120
const LEFT = 34
const BOTTOM = 20

/** 기간별 재생 횟수. 값이 하나뿐이라 한 가지 색만 쓴다. */
export function Timeline({ data }: { data: Stats['timeline'] }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(600)
  const [tip, setTip] = useState<Tip | null>(null)
  useLayoutEffect(() => {
    setWidth(box.current!.clientWidth)
    const observer = new ResizeObserver(() => setWidth(box.current!.clientWidth))
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [])
  const step = niceStep(Math.max(1, ...data.map((item) => item.plays)))
  const top = Math.max(step, Math.ceil(Math.max(...data.map((item) => item.plays)) / step) * step)
  const slot = (width - LEFT) / data.length
  const bar = Math.max(1, Math.min(24, slot - 2))
  const y = (value: number) => 6 + (HEIGHT - 6) * (1 - value / top)
  const labels = Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor((width - LEFT) / 72))))
  return (
    <div className="chart" ref={box} onPointerLeave={() => setTip(null)}>
      <svg width={width} height={HEIGHT + BOTTOM} role="img" aria-label="기간별 재생 횟수">
        {Array.from({ length: Math.round(top / step) + 1 }, (_, index) => index * step).map((value) => (
          <g key={value}>
            <line className="chart__grid" x1={LEFT} x2={width} y1={y(value) + 0.5} y2={y(value) + 0.5} />
            <text className="chart__axis" x={LEFT - 6} y={y(value) + 4} textAnchor="end">{value.toLocaleString('ko-KR')}</text>
          </g>
        ))}
        {data.map((item, index) => {
          const left = LEFT + index * slot + (slot - bar) / 2
          const height = HEIGHT - y(item.plays)
          const radius = Math.min(4, bar / 2, height)
          return (
            <g key={item.label} className="chart__slot" onPointerEnter={() => setTip({ x: Math.min(width - 60, Math.max(60, left + bar / 2)), y: y(item.plays) - 6, value: `${item.plays}회`, label: `${item.label} · ${formatSpan(item.listenedMs)}` })}>
              <rect x={LEFT + index * slot} y={0} width={slot} height={HEIGHT} fill="transparent" />
              {item.plays > 0 && <path className="chart__bar" d={`M${left} ${HEIGHT}v${-(height - radius)}q0 ${-radius} ${radius} ${-radius}h${bar - radius * 2}q${radius} 0 ${radius} ${radius}v${height - radius}z`} />}
              {index % labels === 0 && <text className="chart__axis" x={Math.min(left, width - 40)} y={HEIGHT + 15}>{item.label.slice(item.label.length > 7 ? 5 : 2)}</text>}
            </g>
          )
        })}
      </svg>
      <Tooltip tip={tip} />
    </div>
  )
}

const DAYS = ['일', '월', '화', '수', '목', '금', '토']
/** 어두운 배경에서 많을수록 밝아지는 한 가지 색의 단계 */
const LEVELS = ['#0f1a13', '#0d4420', '#12702f', '#17a83f', '#4be573']

export function HourMap({ hours }: { hours: number[][] }) {
  const [tip, setTip] = useState<Tip | null>(null)
  const max = Math.max(1, ...hours.flat())
  const level = (value: number) => (value === 0 ? 0 : Math.max(1, Math.ceil((value / max) * 4)))
  return (
    <div className="chart heat" onPointerLeave={() => setTip(null)}>
      <div className="heat__grid" role="img" aria-label="요일과 시간대별 재생 횟수">
        {hours.map((row, day) => (
          <div key={day} className="heat__row">
            <span className="chart__axis">{DAYS[day]}</span>
            {row.map((value, hour) => (
              <i
                key={hour} style={{ background: LEVELS[level(value)] }}
                onPointerEnter={(event) => {
                  const cell = event.currentTarget
                  setTip({ x: Math.max(60, cell.offsetLeft + cell.offsetWidth / 2), y: cell.offsetTop - 4, value: `${value}회`, label: `${DAYS[day]}요일 ${hour}시` })
                }}
              />
            ))}
          </div>
        ))}
        <div className="heat__row heat__hours"><span />{Array.from({ length: 24 }, (_, hour) => <span key={hour} className="chart__axis">{hour % 6 === 0 ? hour : ''}</span>)}</div>
      </div>
      <p className="heat__legend">0회 {LEVELS.map((color) => <i key={color} style={{ background: color }} />)} {max}회</p>
      <Tooltip tip={tip} />
    </div>
  )
}
