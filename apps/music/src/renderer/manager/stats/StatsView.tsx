import { useEffect, useState } from 'react'
import { formatDate, formatPercent, formatSpan } from '@shared/format'
import type { Ranked, Stats } from '@shared/types'
import { api } from '../../lib/api'
import { usePreference } from '../../lib/preferences'
import { useStore } from '../../lib/store'
import { attempt, toastError } from '../../state/feedback'
import { library } from '../../state/library'
import { importTakeout } from '../actions'
import { HourMap, Timeline } from './charts'

const PERIODS = [[7, '7일'], [30, '30일'], [90, '90일'], [365, '1년'], [null, '전체']] as const

function Ranking({ title, items, onPlay }: { title: string; items: Ranked[]; onPlay?: (index: number) => void }) {
  const [open, setOpen] = useState(false)
  const max = items[0]?.plays ?? 1
  return (
    <section className="screen card">
      <h3>{title}</h3>
      {!items.length && <p className="card__empty">아직 기록이 없습니다</p>}
      <ol>
        {items.slice(0, open ? items.length : 8).map((item, index) => (
          <li key={item.id} className="rank" title={`${item.name}${item.detail && ` - ${item.detail}`} · ${formatSpan(item.listenedMs)}`} onDoubleClick={() => onPlay?.(index)}>
            <span className="rank__order">{index + 1}</span>
            <span className="rank__name">{item.name}{item.detail && <small>{item.detail}</small>}</span>
            <span className="rank__bar"><i style={{ width: `${(item.plays / max) * 100}%` }} /></span>
            <span className="rank__value">{item.plays}회</span>
          </li>
        ))}
      </ol>
      {items.length > 8 && <button type="button" className="card__more" onClick={() => setOpen(!open)}>{open ? '접기' : `${items.length}위까지 보기`}</button>}
    </section>
  )
}

function Songs({ title, empty, items }: { title: string; empty: string; items: { id: string; name: string; detail: string; value: string }[] }) {
  return (
    <section className="screen card">
      <h3>{title}</h3>
      {!items.length && <p className="card__empty">{empty}</p>}
      <ol>
        {items.slice(0, 8).map((item, index) => (
          <li key={item.id} className="rank rank--plain" title={`${item.name} - ${item.detail}`} onDoubleClick={() => attempt(() => api.playTracks(items.map(({ id }) => id), index))}>
            <span className="rank__name">{item.name}<small>{item.detail}</small></span>
            <span className="rank__value">{item.value}</span>
          </li>
        ))}
      </ol>
    </section>
  )
}

export function StatsView() {
  const [days, setDays] = usePreference<number | null>('statsDays', 30)
  const [stats, setStats] = useState<Stats | null>(null)
  const [table, setTable] = useState(false)
  // 재생 기록이 바뀌면 곡 목록도 바뀌므로 함께 다시 계산한다.
  const tracks = useStore(library, (state) => state.tracks)
  useEffect(() => {
    let active = true
    api.getStats(days).then((value) => {
      if (active) setStats(value)
    }, toastError)
    return () => {
      active = false
    }
  }, [days, tracks])

  const playTop = (index: number) => attempt(() => api.playTracks(stats!.topTracks.map((item) => item.id), index))
  return (
    <section className="stats">
      <header className="tracks__head">
        <h2>통계</h2>
        <div className="segments" role="group" aria-label="기간">
          {PERIODS.map(([value, label]) => <button key={label} type="button" className="key" aria-pressed={days === value} onClick={() => setDays(value)}>{label}</button>)}
        </div>
        <span className="tracks__space" />
        <button type="button" className="btn" onClick={importTakeout}>지난 기록 가져오기…</button>
      </header>
      {stats && (
        <div className="stats__body">
          <dl className="tiles">
            <div className="screen"><dt>들은 시간</dt><dd>{formatSpan(stats.listenedMs)}</dd></div>
            <div className="screen"><dt>재생 횟수</dt><dd>{stats.plays.toLocaleString('ko-KR')}</dd></div>
            <div className="screen"><dt>들은 곡</dt><dd>{stats.tracks.toLocaleString('ko-KR')}</dd></div>
            <div className="screen"><dt>건너뛴 비율</dt><dd>{formatPercent(stats.skipRate)}</dd></div>
          </dl>
          {stats.importedPlays > 0 && <p className="stats__note">가져온 기록 {stats.importedPlays.toLocaleString('ko-KR')}회는 횟수에만 포함됩니다. 들은 시간과 건너뛴 비율은 이 앱에서 재생한 기록으로 계산합니다.</p>}
          <section className="screen card card--wide">
            <h3>{stats.timelineUnit === 'day' ? '날짜별 재생 횟수' : '월별 재생 횟수'}<button type="button" className="card__more" onClick={() => setTable(!table)}>{table ? '그래프로 보기' : '표로 보기'}</button></h3>
            {table ? (
              <div className="card__table"><table>
                <thead><tr><th>{stats.timelineUnit === 'day' ? '날짜' : '월'}</th><th>재생</th><th>들은 시간</th></tr></thead>
                <tbody>{stats.timeline.filter((item) => item.plays || item.listenedMs).reverse().map((item) => <tr key={item.label}><td>{item.label}</td><td>{item.plays}회</td><td>{formatSpan(item.listenedMs)}</td></tr>)}</tbody>
              </table></div>
            ) : <Timeline data={stats.timeline} />}
          </section>
          <Ranking title="많이 들은 곡" items={stats.topTracks} onPlay={playTop} />
          <Ranking title="많이 들은 가수" items={stats.topArtists} />
          <Ranking title="많이 들은 앨범" items={stats.topAlbums} />
          <section className="screen card"><h3>요일과 시간대</h3><HourMap hours={stats.hours} /></section>
          <Songs title="자주 건너뛴 곡" empty="두 번 넘게 건너뛴 곡이 없습니다" items={stats.mostSkipped.map((item) => ({ ...item, value: `${item.starts}번 중 ${item.skips}번` }))} />
          <Songs title="오래 안 들은 곡" empty="90일 넘게 안 들은 단골 곡이 없습니다" items={stats.forgotten.map((item) => ({ ...item, value: formatDate(item.lastPlayedAt) }))} />
        </div>
      )}
    </section>
  )
}
