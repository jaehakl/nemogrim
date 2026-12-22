import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { LuPlus, LuSparkles, LuTrash2 } from 'react-icons/lu'
import { api } from '../api/client'
import type { Draft, Models } from '../api/types'
import { manualDraft, newCharacter, withoutCharacter } from '../lib/story'
import { rememberJob } from '../hooks/useGeneration'
import { hubKey } from '../hooks/queries'
import { Field, Notice, Panel } from './Common'
import { ModelSelects } from './SettingsModal'

const styles = ['서정적 애니메이션풍', '따뜻한 수채화', '어두운 누아르', '직접 입력']

function DraftEditor({ draft, change }: { draft: Draft; change: (value: Draft) => void }) {
  const { context } = draft
  const { world, characters } = context
  const update = (patch: Partial<typeof context>) => change({ ...draft, context: { ...context, ...patch } })
  return (
    <>
      <Field label="스토리 제목" value={draft.title} onChange={(title) => change({ ...draft, title })} />
      <Field
        label="세계관 요약"
        value={world.premise}
        rows={3}
        onChange={(premise) => update({ world: { ...world, premise } })}
      />
      <Field
        label="화풍 앵커"
        value={world.style_anchor}
        onChange={(style_anchor) => update({ world: { ...world, style_anchor } })}
      />
      <div className="row">
        <h3>등장인물</h3>
        <button className="push" onClick={() => update({ characters: [...characters, newCharacter()] })}>
          <LuPlus />
          인물 추가
        </button>
      </div>
      {characters.map((person) => (
        <div key={person.id} className="card stack">
          <div className="row">
            <Field
              label="이름"
              value={person.name}
              onChange={(name) =>
                update({ characters: characters.map((c) => (c.id === person.id ? { ...c, name } : c)) })
              }
            />
            <button
              className="icon"
              aria-label="인물 삭제"
              onClick={() => update(withoutCharacter(context, person.id))}
            >
              <LuTrash2 />
            </button>
          </div>
          {(
            [
              ['personality', '성격'],
              ['visual_anchor', '외형 앵커'],
            ] as const
          ).map(([key, label]) => (
            <Field
              key={key}
              label={label}
              value={person[key]}
              rows={2}
              onChange={(value) =>
                update({
                  characters: characters.map((c) => (c.id === person.id ? { ...c, [key]: value } : c)),
                })
              }
            />
          ))}
        </div>
      ))}
      <Field
        label="첫 장면 입력"
        rows={2}
        value={draft.opening_input_suggestion}
        placeholder="비워 두면 AI가 이야기를 시작합니다."
        onChange={(opening_input_suggestion) => change({ ...draft, opening_input_suggestion })}
      />
    </>
  )
}

export function QuickStartModal({ custom, close }: { custom: boolean; close: () => void }) {
  const navigate = useNavigate()
  const client = useQueryClient()
  const [manual, setManual] = useState(custom)
  const [premise, setPremise] = useState('')
  const [style, setStyle] = useState(styles[0])
  const [own, setOwn] = useState('')
  const [models, setModels] = useState<Models>({ llm_model: null, image_model: null })
  const [draft, edit] = useState<Draft>()
  const preset = style === styles[3] ? own : style
  const generate = useMutation({
    mutationFn: () => api.draft({ ...models, premise, style_preset: preset }),
    onSuccess: (data) => {
      const world = data.context.world
      edit({
        ...data,
        context: {
          ...data.context,
          world: {
            ...world,
            premise: world.premise || data.premise,
            style_anchor: world.style_anchor || preset,
          },
        },
      })
    },
  })
  const create = useMutation({
    mutationFn: (value: Draft) =>
      api.create(
        {
          ...value,
          context: { ...value.context, world: { ...value.context.world, title: value.title } },
        },
        models,
      ),
    onSuccess: ({ story, initial_job }, value) => {
      if (initial_job)
        rememberJob(story.id, { ...initial_job, kind: 'turn', input: value.opening_input_suggestion })
      void client.invalidateQueries({ queryKey: hubKey })
      navigate('/stories/' + story.id)
    },
  })
  return (
    <Panel
      title={draft ? '첫 장면 준비' : manual ? '직접 설정으로 시작' : '빠른 시작'}
      onClose={() => {
        if (!create.isPending) close()
      }}
      footer={
        <>
          <Notice error={generate.error || create.error} />
          <small>{draft ? '02' : '01'} / 02</small>
          {draft ? (
            <>
              <button
                className="push"
                disabled={create.isPending}
                onClick={() => {
                  create.reset()
                  edit(undefined)
                }}
              >
                이전
              </button>
              <button
                className="primary"
                disabled={create.isPending || !draft.title.trim() || !draft.context.world.premise.trim()}
                onClick={() => create.mutate(draft)}
              >
                첫 장면 시작
              </button>
            </>
          ) : (
            <button
              className="primary push"
              disabled={generate.isPending || !premise.trim() || !preset.trim()}
              onClick={() => (manual ? edit(manualDraft(premise, preset)) : generate.mutate())}
            >
              <LuSparkles />
              {manual ? '직접 설정하기' : generate.isPending ? '초안을 쓰는 중…' : 'AI로 초안 만들기'}
            </button>
          )}
        </>
      }
    >
      {draft ? (
        <DraftEditor draft={draft} change={edit} />
      ) : (
        <fieldset className="stack" disabled={generate.isPending}>
          <Field
            label="한 줄 아이디어"
            rows={3}
            value={premise}
            onChange={setPremise}
            placeholder="비 오는 밤, 폐역에서 우연히 만난 두 사람이 오래된 편지를 펼친다."
          />
          <h3>화풍</h3>
          <div className="row wrap">
            {styles.map((s) => (
              <button key={s} aria-pressed={s === style} onClick={() => setStyle(s)}>
                {s}
              </button>
            ))}
          </div>
          {style === styles[3] && <Field label="나만의 화풍" value={own} onChange={setOwn} />}
          <details>
            <summary>AI 모델 선택 · 선택 사항</summary>
            <ModelSelects value={models} change={setModels} />
          </details>
          <label className="row">
            <input type="checkbox" checked={manual} onChange={(e) => setManual(e.target.checked)} />
            직접 인물·세계관 입력하기
          </label>
        </fieldset>
      )}
    </Panel>
  )
}
