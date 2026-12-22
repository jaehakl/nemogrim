import { useMemo, useState } from 'react'
import { evaluateRule, isComplete, ruleContext } from '@shared/rules'
import type { SmartPlaylist, SortKey } from '@shared/types'
import { Modal } from '../../components/Modal'
import { api } from '../../lib/api'
import { useStore } from '../../lib/store'
import { attempt, toast } from '../../state/feedback'
import { library } from '../../state/library'
import { DESCENDING_FIRST, SORT_KEYS, SORT_LABEL } from '../library/rows'
import { show, ui } from '../state'
import { ConditionEditor } from './ConditionEditor'

export function SmartDialog({ initial }: { initial: Pick<SmartPlaylist, 'title' | 'rule'> & { id?: number } }) {
  const [title, setTitle] = useState(initial.title)
  const [rule, setRule] = useState(initial.rule)
  const data = useStore(library, (state) => state)
  const result = useMemo(() => evaluateRule(data.tracks, rule, ruleContext(data.playlists)), [data, rule])
  const ready = title.trim() !== '' && rule.conditions.some(isComplete)
  const close = () => ui.set({ smart: null })

  function save() {
    attempt(async () => {
      const conditions = rule.conditions.filter(isComplete)
      const id = await api.saveSmart({ id: initial.id, title, rule: { ...rule, conditions } })
      close()
      show({ type: 'smart', id })
      toast(`"${title.trim()}" 저장`)
    })
  }

  return (
    <Modal title={initial.id === undefined ? '새 자동 목록' : '자동 목록 편집'} onClose={close} wide>
      <form onSubmit={(event) => {
        event.preventDefault()
        if (ready) save()
      }}>
        <label className="form-row">제목
          <input className="field" value={title} autoFocus maxLength={150} placeholder="예: 요즘 자주 듣는 곡" onChange={(event) => setTitle(event.target.value)} />
        </label>
        <div className="form-row">조건
          <ConditionEditor match={rule.match} conditions={rule.conditions} onChange={(match, conditions) => setRule({ ...rule, match, conditions })} />
        </div>
        <div className="condition">
          <span>정렬</span>
          <select className="field" aria-label="정렬 기준" value={rule.sort.key} onChange={(event) => {
            const key = event.target.value as SortKey
            setRule({ ...rule, sort: { key, descending: DESCENDING_FIRST.has(key) } })
          }}>
            {SORT_KEYS.filter((key) => key !== 'position').map((key) => <option key={key} value={key}>{SORT_LABEL[key]}</option>)}
          </select>
          <select className="field" aria-label="정렬 방향" value={rule.sort.descending ? 'desc' : 'asc'} onChange={(event) => setRule({ ...rule, sort: { ...rule.sort, descending: event.target.value === 'desc' } })}>
            <option value="desc">큰 값부터</option>
            <option value="asc">작은 값부터</option>
          </select>
          <span>최대</span>
          <input className="field condition__number" type="number" min={1} aria-label="최대 곡 수" placeholder="전체" value={rule.limit ?? ''}
            onChange={(event) => setRule({ ...rule, limit: event.target.valueAsNumber > 0 ? Math.floor(event.target.valueAsNumber) : null })} />
          <span>곡</span>
        </div>
        <p className="preview">지금 {result.length}곡{result.length > 0 && `: ${result.slice(0, 5).map((track) => track.title).join(', ')}${result.length > 5 ? ' …' : ''}`}</p>
        <footer className="modal__footer">
          <button type="button" className="btn" onClick={close}>취소</button>
          <button type="submit" className="btn btn--primary" disabled={!ready}>저장</button>
        </footer>
      </form>
    </Modal>
  )
}
