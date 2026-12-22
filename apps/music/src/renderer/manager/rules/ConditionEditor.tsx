import { FiPlus, FiX } from 'react-icons/fi'
import type { Condition, Rule } from '@shared/types'
import { useStore } from '../../lib/store'
import { library } from '../../state/library'

const FIELDS: Record<Condition['field'], string> = {
  plays: '재생 횟수', played: '최근 재생', skipRate: '건너뛴 비율', tag: '태그', artist: '가수', title: '제목', album: '앨범', playlist: '재생목록', minutes: '길이',
}
const OPS: Record<Condition['field'], [string, string][]> = {
  plays: [['min', '회 이상'], ['max', '회 이하']], skipRate: [['min', '% 이상'], ['max', '% 이하']], minutes: [['min', '분 이상'], ['max', '분 이하']],
  played: [['is', '일 안에 들음'], ['not', '일 동안 안 들음']],
  tag: [['is', '있음'], ['not', '없음']], playlist: [['is', '에 들어 있음'], ['not', '에 없음']],
  artist: [['is', '포함'], ['not', '포함 안 함']], title: [['is', '포함'], ['not', '포함 안 함']], album: [['is', '포함'], ['not', '포함 안 함']],
}
const PERIODS = [[0, '전체 기간'], [7, '최근 7일'], [30, '최근 30일'], [90, '최근 90일'], [365, '최근 1년']] as const

function initial(field: Condition['field']): Condition {
  switch (field) {
    case 'plays': return { field, op: 'min', value: 5, days: 30 }
    case 'played': return { field, op: 'not', value: 90 }
    case 'skipRate': return { field, op: 'min', value: 50 }
    case 'minutes': return { field, op: 'max', value: 4 }
    default: return { field, op: 'is', value: '' }
  }
}

export function ConditionEditor({ match, conditions, onChange }: {
  match: Rule['match']
  conditions: Condition[]
  onChange: (match: Rule['match'], conditions: Condition[]) => void
}) {
  const playlists = useStore(library, (state) => state.playlists)
  const tracks = useStore(library, (state) => state.tracks)
  const tags = [...new Set(tracks.flatMap((track) => track.tags))].sort((a, b) => a.localeCompare(b, 'ko'))
  const change = (index: number, next: Condition) => onChange(match, conditions.map((item, at) => (at === index ? next : item)))

  return (
    <div className="conditions">
      {conditions.map((condition, index) => (
        <div key={index} className="condition">
          <select className="field" aria-label="조건 항목" value={condition.field} onChange={(event) => change(index, initial(event.target.value as Condition['field']))}>
            {Object.entries(FIELDS).map(([field, label]) => <option key={field} value={field}>{label}</option>)}
          </select>
          {condition.field === 'plays' && (
            <select className="field" aria-label="기간" value={condition.days} onChange={(event) => change(index, { ...condition, days: Number(event.target.value) })}>
              {PERIODS.map(([days, label]) => <option key={days} value={days}>{label}</option>)}
            </select>
          )}
          {condition.field === 'tag' || condition.field === 'playlist' ? (
            <select className="field condition__value" aria-label="값" value={condition.value} onChange={(event) => change(index, { ...condition, value: event.target.value })}>
              <option value="">고르세요</option>
              {condition.field === 'tag'
                ? tags.map((tag) => <option key={tag} value={tag}>{tag}</option>)
                : playlists.map((playlist) => <option key={playlist.id} value={playlist.id}>{playlist.title}</option>)}
            </select>
          ) : typeof condition.value === 'string' ? (
            <input className="field condition__value" aria-label="값" value={condition.value} placeholder={FIELDS[condition.field]}
              onChange={(event) => change(index, { ...condition, value: event.target.value } as Condition)} />
          ) : (
            <input className="field condition__number" aria-label="값" type="number" min={0} max={condition.field === 'skipRate' ? 100 : undefined} step={condition.field === 'minutes' ? 0.5 : 1}
              value={Number.isFinite(condition.value) ? condition.value : ''}
              onChange={(event) => change(index, { ...condition, value: event.target.valueAsNumber } as Condition)} />
          )}
          <select className="field" aria-label="비교" value={condition.op} onChange={(event) => change(index, { ...condition, op: event.target.value } as Condition)}>
            {OPS[condition.field].map(([op, label]) => <option key={op} value={op}>{label}</option>)}
          </select>
          <button type="button" className="icon-btn" aria-label="조건 삭제" onClick={() => onChange(match, conditions.filter((_, at) => at !== index))}><FiX /></button>
        </div>
      ))}
      <div className="condition">
        <button type="button" className="btn" onClick={() => onChange(match, [...conditions, initial('plays')])}><FiPlus /> 조건 추가</button>
        {conditions.length > 1 && (
          <select className="field" aria-label="조합 방식" value={match} onChange={(event) => onChange(event.target.value as Rule['match'], conditions)}>
            <option value="all">모두 만족</option>
            <option value="any">하나라도 만족</option>
          </select>
        )}
      </div>
    </div>
  )
}
