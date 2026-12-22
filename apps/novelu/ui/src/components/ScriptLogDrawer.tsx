import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { LuGitBranch, LuPencil, LuRefreshCw } from 'react-icons/lu'
import { api, type BeatEdit } from '../api/client'
import type { Beat, Turn } from '../api/types'
import { useRefreshStory } from '../hooks/queries'
import { imageUrl } from '../lib/story'
import { Field, Notice, Panel } from './Common'

function BeatLine({ beat, turn }: { beat: Beat; turn: Turn }) {
  const [edit, set] = useState<BeatEdit>()
  const refresh = useRefreshStory(turn.story_id)
  const save = useMutation({
    mutationFn: (data: BeatEdit) => {
      const speaker = turn.context_snapshot.characters.find((c) => c.name === data.speaker_name)
      const dialogue = data.kind === 'dialogue'
      return api.beat(beat.id, {
        ...data,
        speaker_name: dialogue ? data.speaker_name : null,
        speaker_id: dialogue
          ? data.speaker_name === beat.speaker_name
            ? beat.speaker_id
            : (speaker?.id ?? null)
          : null,
        delivery_cue_ko: dialogue ? data.delivery_cue_ko : null,
      })
    },
    onSuccess: async () => {
      await refresh()
      set(undefined)
    },
  })
  if (!edit)
    return (
      <div className="line row">
        <p>
          {beat.kind === 'dialogue' && (
            <>
              <b>{beat.speaker_name || beat.speaker_id} </b>
              <small>{beat.delivery_cue_ko}</small>
              <br />
            </>
          )}
          {beat.text_ko}
        </p>
        <button
          aria-label="비트 수정"
          className="icon push"
          onClick={() =>
            set({
              kind: beat.kind,
              speaker_name: beat.speaker_name,
              speaker_id: beat.speaker_id,
              delivery_cue_ko: beat.delivery_cue_ko,
              text_ko: beat.text_ko,
            })
          }
        >
          <LuPencil />
        </button>
      </div>
    )
  return (
    <div className="stack inset">
      <label>
        종류
        <select value={edit.kind} onChange={(e) => set({ ...edit, kind: e.target.value as Beat['kind'] })}>
          <option value="narration">지문</option>
          <option value="dialogue">대사</option>
        </select>
      </label>
      {edit.kind === 'dialogue' && (
        <div className="columns">
          <Field
            label="화자"
            value={edit.speaker_name ?? ''}
            onChange={(speaker_name) => set({ ...edit, speaker_name })}
          />
          <Field
            label="말투"
            value={edit.delivery_cue_ko ?? ''}
            onChange={(delivery_cue_ko) => set({ ...edit, delivery_cue_ko })}
          />
        </div>
      )}
      <Field label="본문" rows={3} value={edit.text_ko} onChange={(text_ko) => set({ ...edit, text_ko })} />
      <Notice error={save.error} />
      <div className="row">
        <button className="push" onClick={() => set(undefined)}>
          취소
        </button>
        <button
          disabled={
            save.isPending || !edit.text_ko.trim() || (edit.kind === 'dialogue' && !edit.speaker_name?.trim())
          }
          onClick={() => save.mutate(edit)}
        >
          비트 저장
        </button>
      </div>
    </div>
  )
}

interface Actions {
  image: (turn: Turn) => void
  regenerate: (turn: Turn, fork?: boolean) => void
  branch: (text: string, from: Turn) => void
  pending: boolean
  error: Error | null
}

function LogTurn({ turn, latest, actions }: { turn: Turn; latest: boolean; actions: Actions }) {
  const [zoom, show] = useState(false)
  const [fork, toggle] = useState(false)
  const [text, write] = useState('')
  const [prompt, edit] = useState(turn.image_prompt)
  const [negative, exclude] = useState(turn.negative_prompt)
  const refresh = useRefreshStory(turn.story_id)
  const save = useMutation({
    mutationFn: async (redraw: boolean) => {
      const updated = await api.prompts(turn.id, { image_prompt: prompt, negative_prompt: negative })
      await refresh()
      if (redraw) actions.image(updated)
    },
  })
  const src = imageUrl(turn)
  return (
    <section className="stack card">
      <div className="row">
        {src && (
          <button className="thumb" onClick={() => show(true)} aria-label="그림 확대">
            <img src={src} alt="" />
          </button>
        )}
        <div>
          <small>턴 #{turn.turn_index}</small>
          <h3>{turn.summary || '생성 중단'}</h3>
        </div>
      </div>
      {zoom && (
        <Panel title={'턴 #' + turn.turn_index} wide onClose={() => show(false)}>
          <img className="zoom" src={src} alt={turn.summary} />
        </Panel>
      )}
      <p className="quote">{turn.is_auto_continue ? 'AI에게 계속 진행 요청' : turn.user_input}</p>
      {turn.beats.map((beat) => (
        <BeatLine key={beat.id} beat={beat} turn={turn} />
      ))}
      {turn.beats.length > 0 && (
        <details>
          <summary>그림 프롬프트 보기·수정</summary>
          <div className="stack">
            <Field label="그림 프롬프트" rows={4} value={prompt} onChange={edit} />
            <Field label="제외 프롬프트" rows={2} value={negative} onChange={exclude} />
            <small>CFG가 필요한 모델에서는 설정의 CFG 스케일을 1보다 크게 지정하면 제외 프롬프트가 적용됩니다.</small>
            <Notice error={save.error} />
            <div className="row wrap">
              <button disabled={save.isPending} onClick={() => save.mutate(false)}>
                프롬프트 저장
              </button>
              <button disabled={save.isPending || actions.pending} onClick={() => save.mutate(true)}>
                <LuRefreshCw />
                그림 재생성
              </button>
            </div>
          </div>
        </details>
      )}
      {latest ? (
        <div className="row wrap">
          <button disabled={actions.pending} onClick={() => actions.regenerate(turn)}>
            이 턴 전체 재생성
          </button>
          <button disabled={actions.pending} onClick={() => actions.regenerate(turn, true)}>
            새 분기로 재생성
          </button>
        </div>
      ) : (
        <>
          <button onClick={() => toggle(!fork)} aria-expanded={fork}>
            <LuGitBranch />
            여기서 분기하기
          </button>
          {fork && (
            <>
              <Field
                label="새 분기의 첫 입력"
                value={text}
                onChange={write}
                rows={2}
                placeholder="같은 순간, 다른 선택을 들려주세요."
              />
              <div className="row wrap">
                <button disabled={actions.pending} onClick={() => actions.branch('', turn)}>
                  계속 진행
                </button>
                <button
                  className="primary"
                  disabled={!text.trim() || actions.pending}
                  onClick={() => actions.branch(text, turn)}
                >
                  분기 시작
                </button>
              </div>
            </>
          )}
        </>
      )}
    </section>
  )
}

export function ScriptLogDrawer({
  turns,
  close,
  actions,
}: {
  turns: Turn[]
  close: () => void
  actions: Actions
}) {
  return (
    <Panel
      drawer
      title="스크립트 로그"
      onClose={close}
      shortcut="l"
      footer={actions.error && <Notice error={actions.error} />}
    >
      {turns
        .filter((t) => t.turn_index || t.beats.length)
        .map((turn) => (
          <LogTurn key={turn.id} turn={turn} latest={turn.id === turns.at(-1)?.id} actions={actions} />
        ))}
      {!turns.some((t) => t.turn_index) && <small>첫 장면을 기다리고 있어요.</small>}
    </Panel>
  )
}
