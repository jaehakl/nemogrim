import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { LuLock, LuLockOpen, LuPlus } from 'react-icons/lu'
import { api } from '../api/client'
import type { Note, StoryContext, Turn } from '../api/types'
import { newCharacter, toggle, withoutCharacter } from '../lib/story'
import { useRefreshStory } from '../hooks/queries'
import { Field, Notice, Panel } from './Common'

const tabs = [
  ['current_scene', '현재 장면'],
  ['characters', '등장인물'],
  ['relationships', '관계'],
  ['memory', '기억·사실'],
  ['world', '세계관·화풍'],
] as const
const sceneFields = [
  ['location', '장소'],
  ['time_of_day', '시간대'],
  ['weather', '날씨'],
  ['lighting_mood', '조명'],
  ['atmosphere', '분위기'],
  ['ongoing_situation', '진행 중인 상황'],
] as const
const personFields = [
  ['name', '이름'],
  ['role', '역할'],
  ['personality', '성격'],
  ['speech_style', '말투'],
  ['visual_anchor', '외형 앵커'],
  ['current_outfit', '현재 복장'],
  ['current_emotion', '현재 감정'],
  ['current_location', '현재 위치'],
  ['recent_knowledge', '최근 알게 된 정보'],
] as const

function Pin({ name, pinned, change }: { name: string; pinned: boolean; change: () => void }) {
  return (
    <button className="pin push" aria-label={name + ' 잠금'} aria-pressed={pinned} onClick={change}>
      {pinned ? <LuLock /> : <LuLockOpen />}
      {pinned ? '잠김' : '잠금'}
    </button>
  )
}

interface Props {
  turn: Turn
  close: () => void
  saved: () => void
}

export function ContextDrawer({ turn, close, saved }: Props) {
  const [target] = useState(turn)
  const [tab, select] = useState<keyof StoryContext>('current_scene')
  const [context, set] = useState(target.context_snapshot)
  const { world, current_scene: scene, characters, relationships, memory } = context
  const stale = turn.id !== target.id
  const refresh = useRefreshStory(target.story_id)
  const save = useMutation({
    mutationFn: () => api.context(target.id, context),
    onSuccess: async () => {
      await refresh()
      saved()
      close()
    },
  })
  const invalid = [...memory.facts, ...world.rules].some((n) => !n.text.trim())
  function commit() {
    if (save.isPending) return
    if (context === target.context_snapshot) close()
    else if (!invalid) save.mutate()
  }
  function diff(field: string, id?: string) {
    const found = target.context_diff.find(
      (d) => d.section === tab && d.field === field && d.target_id === (id ?? null),
    )
    if (!found) return null
    const format = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value))
    return (
      <small className="diff" title={format(found.before) + ' → ' + format(found.after)}>
        방금 변경됨
      </small>
    )
  }
  function notes(list: Note[], label: string, update: (items: Note[]) => void) {
    return (
      <>
        {list.map((note) => {
          const patch = (changes: Partial<Note>) =>
            update(list.map((n) => (n.id === note.id ? { ...n, ...changes } : n)))
          return (
            <div key={note.id} className="card">
              <Field
                label={label}
                value={note.text}
                rows={2}
                onChange={(text) => patch({ text })}
                extra={
                  <>
                    {diff(tab === 'world' ? 'rules' : 'facts', note.id)}
                    {diff('text', note.id)}
                    <Pin name={label} pinned={note.pinned} change={() => patch({ pinned: !note.pinned })} />
                    <button className="ghost" onClick={() => update(list.filter((n) => n.id !== note.id))}>
                      삭제
                    </button>
                  </>
                }
              />
            </div>
          )
        })}
        <button onClick={() => update([...list, { id: crypto.randomUUID(), text: '', pinned: false }])}>
          <LuPlus />
          {label} 추가
        </button>
      </>
    )
  }
  return (
    <Panel
      title="컨텍스트"
      drawer
      shortcut="c"
      onClose={commit}
      footer={
        <>
          <Notice error={invalid ? '빈 규칙이나 사실을 작성하거나 삭제해 주세요.' : save.error} />
          <button disabled={save.isPending} onClick={close}>
            변경 취소
          </button>
          <button className="primary push" disabled={invalid || save.isPending} onClick={commit}>
            컨텍스트 저장
          </button>
        </>
      }
    >
      <nav className="tabs row">
        {tabs.map(([key, name]) => (
          <button key={key} aria-pressed={key === tab} onClick={() => select(key)}>
            {name}
          </button>
        ))}
      </nav>
      <small>잠근 내용은 AI가 변경할 수 없습니다. 닫으면 수정 내용이 저장됩니다.</small>
      {stale && (
        <Notice
          error={`새 장면이 도착했습니다. 저장하면 원래 열었던 턴 #${target.turn_index} 컨텍스트에만 반영됩니다.`}
        />
      )}
      <fieldset className="stack" disabled={save.isPending}>
        {tab === 'current_scene' && (
          <>
            {sceneFields.map(([key, label]) => (
              <Field
                key={key}
                label={label}
                value={scene[key]}
                rows={key === 'ongoing_situation' ? 3 : 1}
                extra={diff(key)}
                onChange={(value) => set({ ...context, current_scene: { ...scene, [key]: value } })}
              />
            ))}
            <h3>현장에 있는 인물 {diff('present_character_ids')}</h3>
            <div className="row wrap">
              {characters.map((c) => (
                <button
                  key={c.id}
                  aria-pressed={scene.present_character_ids.includes(c.id)}
                  onClick={() =>
                    set({
                      ...context,
                      current_scene: {
                        ...scene,
                        present_character_ids: toggle(scene.present_character_ids, c.id),
                      },
                    })
                  }
                >
                  {c.name || '이름 없음'}
                </button>
              ))}
            </div>
          </>
        )}
        {tab === 'characters' && (
          <>
            {characters.map((c) => {
              const patch = (changes: Partial<typeof c>) =>
                set({
                  ...context,
                  characters: characters.map((p) => (p.id === c.id ? { ...p, ...changes } : p)),
                })
              return (
                <section className="stack card" key={c.id}>
                  <div className="row wrap">
                    <h3>{c.name || '새 인물'}</h3>
                    {diff('characters', c.id)}
                    {c.is_temporary && (
                      <button onClick={() => patch({ is_temporary: false })}>정식 인물로 승격</button>
                    )}
                    <button
                      className="push ghost"
                      onClick={() => {
                        const linked = relationships.some((r) => r.source_id === c.id || r.target_id === c.id)
                        if (!linked || window.confirm('이 인물과 연결된 관계도 함께 삭제할까요?'))
                          set(withoutCharacter(context, c.id))
                      }}
                    >
                      인물 삭제
                    </button>
                  </div>
                  {personFields.map(([key, label]) => {
                    const visual = key === 'visual_anchor'
                    const pinned = visual ? c.visual_anchor_pinned : c.pinned_fields.includes(key)
                    return (
                      <Field
                        key={key}
                        label={label}
                        value={c[key]}
                        rows={visual ? 3 : 1}
                        onChange={(value) => patch({ [key]: value })}
                        extra={
                          <>
                            {diff(key, c.id)}
                            <Pin
                              name={label}
                              pinned={pinned}
                              change={() =>
                                patch(
                                  visual
                                    ? { visual_anchor_pinned: !pinned }
                                    : { pinned_fields: toggle(c.pinned_fields, key) },
                                )
                              }
                            />
                          </>
                        }
                      />
                    )
                  })}
                </section>
              )
            })}
            <button onClick={() => set({ ...context, characters: [...characters, newCharacter()] })}>
              <LuPlus />
              인물 추가
            </button>
          </>
        )}
        {tab === 'relationships' && (
          <>
            {relationships.map((r) => {
              const patch = (changes: Partial<typeof r>) =>
                set({
                  ...context,
                  relationships: relationships.map((p) => (p.id === r.id ? { ...p, ...changes } : p)),
                })
              return (
                <section className="card stack" key={r.id}>
                  <div className="row wrap">
                    {diff('relationships', r.id)}
                    <Pin name="관계" pinned={r.pinned} change={() => patch({ pinned: !r.pinned })} />
                    <button
                      onClick={() =>
                        set({ ...context, relationships: relationships.filter((p) => p.id !== r.id) })
                      }
                    >
                      관계 삭제
                    </button>
                  </div>
                  <div className="columns">
                    {(['source_id', 'target_id'] as const).map((k) => (
                      <label key={k}>
                        {k === 'source_id' ? '인물' : '상대'} {diff(k, r.id)}
                        <select value={r[k]} onChange={(e) => patch({ [k]: e.target.value })}>
                          <option value="">선택</option>
                          {r[k] && !characters.some((c) => c.id === r[k]) && <option>{r[k]}</option>}
                          {characters.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>
                  {(
                    [
                      ['label', '관계 이름'],
                      ['summary', '관계 요약'],
                      ['recent_change', '최근 변화'],
                    ] as const
                  ).map(([key, label]) => (
                    <Field
                      key={key}
                      label={label}
                      rows={2}
                      value={r[key]}
                      extra={diff(key, r.id)}
                      onChange={(v) => patch({ [key]: v })}
                    />
                  ))}
                </section>
              )
            })}
            <button
              onClick={() =>
                set({
                  ...context,
                  relationships: [
                    ...relationships,
                    {
                      id: crypto.randomUUID(),
                      source_id: characters[0]?.id ?? '',
                      target_id: characters[1]?.id ?? '',
                      label: '',
                      summary: '',
                      recent_change: '',
                      pinned: false,
                    },
                  ],
                })
              }
            >
              <LuPlus />
              관계 추가
            </button>
          </>
        )}
        {tab === 'memory' && (
          <>
            <Field
              label="장기 요약"
              rows={5}
              value={memory.long_term_summary}
              extra={diff('long_term_summary')}
              onChange={(long_term_summary) => set({ ...context, memory: { ...memory, long_term_summary } })}
            />
            {notes(memory.facts, '핵심 사실', (facts) => set({ ...context, memory: { ...memory, facts } }))}
          </>
        )}
        {tab === 'world' && (
          <>
            {(
              [
                ['title', '세계관 제목'],
                ['genre', '장르'],
                ['tone', '문체와 분위기'],
                ['premise', '핵심 배경'],
                ['style_anchor', '화풍 앵커'],
              ] as const
            ).map(([key, label]) => (
              <Field
                key={key}
                label={label}
                rows={key === 'premise' || key === 'style_anchor' ? 3 : 1}
                value={world[key]}
                onChange={(v) => set({ ...context, world: { ...world, [key]: v } })}
                extra={
                  <>
                    {diff(key)}
                    {key === 'style_anchor' && (
                      <Pin
                        name={label}
                        pinned={world.style_anchor_pinned}
                        change={() =>
                          set({
                            ...context,
                            world: { ...world, style_anchor_pinned: !world.style_anchor_pinned },
                          })
                        }
                      />
                    )}
                  </>
                }
              />
            ))}
            {notes(world.rules, '규칙', (rules) => set({ ...context, world: { ...world, rules } }))}
          </>
        )}
      </fieldset>
    </Panel>
  )
}
