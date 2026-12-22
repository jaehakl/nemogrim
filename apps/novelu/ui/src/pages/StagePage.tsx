import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router-dom'
import {
  LuArrowLeft,
  LuBookOpen,
  LuEllipsis,
  LuGitBranch,
  LuLayers,
  LuRefreshCw,
  LuRotateCcw,
  LuSend,
  LuSparkles,
  LuX,
} from 'react-icons/lu'
import { api } from '../api/client'
import type { Branch, StoryWithBranches, Turn } from '../api/types'
import { historyKey, storyKey, useRelease } from '../hooks/queries'
import { hasActiveJob, useGeneration } from '../hooks/useGeneration'
import { imageUrl } from '../lib/story'
import { Notice, Panel } from '../components/Common'
import { BranchTreeModal } from '../components/BranchTreeModal'
import { ContextDrawer } from '../components/ContextDrawer'
import { ScriptLogDrawer } from '../components/ScriptLogDrawer'
import { SettingsModal } from '../components/SettingsModal'
import { Reader } from '../components/Reader'
import { ReplayView } from './ReplayView'

type Popup = 'log' | 'context' | 'branches' | 'settings' | 'menu' | 'raw'
type Request =
  | { kind: 'turn'; input: string; from?: Turn }
  | { kind: 'image'; turn: Turn }
  | { kind: 'regenerate'; turn: Turn; fork?: boolean }

interface Props {
  story: StoryWithBranches
  branch: Branch
  turns: Turn[]
  switching: boolean
}

function Play({ story, branch, turns, switching }: Props) {
  const { job, preview, lastRawLlm, start, result, recovery, cancel, message, notify } = useGeneration(
    story.id,
    branch.id,
  )
  const release = useRelease()
  const [popup, show] = useState<Popup>()
  const [showLiveRaw, toggleLiveRaw] = useState(true)
  const [draft, write] = useState<string>()
  const [expanded, expand] = useState<boolean>()
  const [draftBranch, changeBranch] = useState(branch.id)
  if (draftBranch !== branch.id) {
    changeBranch(branch.id)
    write(undefined)
    expand(undefined)
  }
  const [typing, focus] = useState(false)
  const close = () => show(undefined)
  const head = turns.at(-1)!
  const restored = recovery?.branch && recovery.branch !== branch.id ? undefined : recovery
  const text =
    draft ?? restored?.text ?? (!head.beats.length && head.status !== 'generating' ? head.user_input : '')
  const submit = useMutation({
    mutationFn: async (request: Request) => {
      const { kind } = request
      if (kind === 'turn') {
        const accepted = await api.append(story.id, branch.id, request.input, request.from?.id)
        const original = request.from ? request.input : request.input || text
        return { ...accepted, kind, input: original }
      }
      const turn = request.turn
      if (kind === 'image') return { ...(await api.image(turn.id)), kind, input: '' }
      return { ...(await api.regenerate(turn.id, request.fork)), kind, input: turn.user_input }
    },
    onSuccess: (accepted) => {
      close()
      focus(false)
      if (accepted.kind !== 'image') {
        write(undefined)
        expand(undefined)
      }
      start(accepted)
    },
  })
  const actions = {
    pending: submit.isPending,
    error: submit.error,
    image: (turn: Turn) => submit.mutate({ kind: 'image', turn }),
    regenerate: (turn: Turn, fork?: boolean) => submit.mutate({ kind: 'regenerate', turn, fork }),
    branch: (input: string, from?: Turn) => submit.mutate({ kind: 'turn', input, from }),
  }
  const active = !!job || head.status === 'generating'
  const busy = active || switching || submit.isPending
  const previewBeats = preview.beats ?? (!job && head.beats.length ? head.beats : undefined)
  const previewing = active && story.settings.display_mode === 'text_first' && previewBeats
  const waiting = (active && !previewing) || switching
  const previous = turns.filter((t) => t.image_url).at(-1)
  const ready = preview.image_url && job && (job.kind !== 'image' || job.turn_id === head.id)
  const src = ready ? preview.image_url + '?v=' + job.job_id : imageUrl(previous)
  const visible = head.beats.length ? head : turns.filter((t) => t.beats.length).at(-1)
  const beats = previewing || visible?.beats || []
  const progress = preview.progress
  const drawing = preview.drawing || job?.kind === 'image' || (head.image_status === 'generating' && !job)

  return (
    <>
      <Reader
        beats={beats}
        src={src}
        waiting={waiting}
        paused={!!popup || typing}
        shortcut={(key) => {
          if (key === 'escape') close()
          else if (!busy) show(key === 'l' ? 'log' : 'context')
        }}
        top={
          <header className="top row wrap">
            <Link className="button ghost" to="/">
              <LuArrowLeft />
              허브
            </Link>
            <strong>{story.title}</strong>
            <span className="badge">{branch.name}</span>
            <small>턴 #{head.turn_index}</small>
            <div className="row push">
              <button className="ghost" disabled={busy} title="로그 (L)" onClick={() => show('log')}>
                <LuBookOpen />
                로그
              </button>
              <button className="ghost" disabled={busy} title="컨텍스트 (C)" onClick={() => show('context')}>
                <LuLayers />
                컨텍스트
              </button>
              <button className="ghost" disabled={busy} onClick={() => show('branches')}>
                <LuGitBranch />
                분기
              </button>
              {!busy && (
                <Link className="button ghost" to={'/stories/' + story.id + '/replay'}>
                  <LuRotateCcw />
                  리플레이
                </Link>
              )}
              <button
                className="icon"
                aria-label="메뉴"
                disabled={busy}
                aria-expanded={popup === 'menu'}
                onClick={() => show(popup ? undefined : 'menu')}
              >
                <LuEllipsis />
              </button>
            </div>
            {popup === 'menu' && (
              <div className="menu stack">
                <button disabled={busy || !head.beats.length} onClick={() => actions.image(head)}>
                  그림 재생성
                </button>
                <button disabled={busy || !head.turn_index} onClick={() => actions.regenerate(head)}>
                  턴 재생성
                </button>
                <button onClick={() => show('raw')}>LLM 원문 (디버그)</button>
                <button onClick={() => show('settings')}>설정</button>
                <button
                  disabled={release.isPending}
                  onClick={() =>
                    release.mutate('all', {
                      onSuccess: () => {
                        notify('GPU 세션 해제 요청을 처리했습니다.')
                        close()
                      },
                    })
                  }
                >
                  GPU 세션 해제
                </button>
                <Notice error={release.error} />
              </div>
            )}
          </header>
        }
        overlay={
          <>
            {!busy && head.beats.length > 0 && ['failed', 'cancelled'].includes(head.image_status) && (
              <button className="retry" onClick={() => actions.image(head)}>
                <LuRefreshCw />
                그림 다시 생성
              </button>
            )}
            {message && (
              <div className="toast row" role="status">
                {message}
                <button className="icon" aria-label="알림 닫기" onClick={() => notify('')}>
                  <LuX />
                </button>
              </div>
            )}
            <Notice error={submit.error ?? (job && cancel.error)} />
            {(active || switching) && (
              <div className="stack">
                <div className="progress row wrap" role="status">
                  <i className="spinner" />
                  {switching || result
                    ? '장면을 불러오는 중…'
                    : drawing
                      ? '장면을 그리는 중…'
                      : '장면을 구상하는 중…'}
                  {progress?.step != null && progress.total_steps && (
                    <span>
                      ({progress.step} / {progress.total_steps})
                    </span>
                  )}
                  {preview.disconnected && <small>연결 복구 중…</small>}
                  {job && job.kind !== 'image' && (
                    <button className="ghost" onClick={() => toggleLiveRaw(!showLiveRaw)}>
                      {showLiveRaw ? '원문 숨김' : '원문 보기'}
                    </button>
                  )}
                  {job && !result && (
                    <button disabled={cancel.isPending} onClick={() => cancel.mutate(job.job_id)}>
                      취소
                    </button>
                  )}
                </div>
                {showLiveRaw && job && job.kind !== 'image' && (
                  <pre className="raw-stream" aria-label="LLM 실시간 원문">
                    {preview.rawLlm || 'LLM 토큰 응답 대기 중…'}
                  </pre>
                )}
              </div>
            )}
          </>
        }
        forceOpen={!head.beats.length || (expanded ?? !!restored)}
        onInputToggle={() => expand(!(expanded ?? !!restored))}
        input={
          active
            ? undefined
            : (open) => (
                <div className="expand" aria-hidden={!open} inert={!open}>
                  <div>
                    <div className="composer row wrap">
                      <textarea
                        rows={2}
                        aria-label="다음 장면 입력"
                        disabled={busy}
                        value={text}
                        onChange={(e) => write(e.target.value)}
                        onFocus={() => focus(true)}
                        onBlur={() => focus(false)}
                        placeholder="인물의 행동이나 원하는 다음 전개를 자유롭게 들려주세요…"
                      />
                      <button className="ghost push" disabled={busy} onClick={() => actions.branch('')}>
                        <LuSparkles />
                        계속 진행
                      </button>
                      <button
                        className="primary"
                        disabled={busy || !text.trim()}
                        onClick={() => actions.branch(text)}
                      >
                        전송
                        <LuSend />
                      </button>
                    </div>
                  </div>
                </div>
              )
        }
      />
      {popup === 'log' && <ScriptLogDrawer turns={turns} close={close} actions={actions} />}
      {popup === 'context' && (
        <ContextDrawer turn={head} close={close} saved={() => notify('컨텍스트를 저장했습니다.')} />
      )}
      {popup === 'branches' && <BranchTreeModal id={story.id} close={close} />}
      {popup === 'settings' && <SettingsModal story={story} close={close} />}
      {popup === 'raw' && (
        <Panel title="LLM 원문 응답 (디버그)" wide onClose={close}>
          <pre className="raw-stream modal-raw">
            {preview.rawLlm || lastRawLlm || '아직 수신된 LLM 원문 응답이 없습니다.'}
          </pre>
        </Panel>
      )}
    </>
  )
}

export function StagePage({ replay = false }: { replay?: boolean }) {
  const id = useParams().storyId!
  const story = useQuery({
    queryKey: storyKey(id),
    queryFn: () => api.story(id),
    staleTime: 0,
    refetchInterval: (q) => (q.state.error ? 5000 : false),
  })
  const branch = story.data?.branches.find((b) => b.id === story.data?.active_branch_id)
  const history = useQuery({
    queryKey: historyKey(id, branch?.id ?? '', replay),
    enabled: !!branch,
    placeholderData: (previous, query) =>
      query?.queryKey[1] === id && query.queryKey[2] === (replay ? 'replay' : 'history')
        ? previous
        : undefined,
    staleTime: 0,
    queryFn: async () => {
      const turns = await api.history(branch!.id, replay)
      if (replay || turns.length) return turns
      return [await api.turn(branch!.head_turn_id)]
    },
    refetchInterval: (q) =>
      q.state.error || (q.state.data?.some((t) => t.status === 'generating') && !hasActiveJob(id))
        ? 5000
        : false,
  })
  const error = story.error ?? history.error
  if (!story.data || !branch || !history.data)
    return (
      <main className="center">
        {error ? <Notice error={error} /> : <p>이야기를 불러오는 중…</p>}
        <Link to="/">← 허브</Link>
      </main>
    )
  return replay ? (
    <ReplayView story={story.data} turns={history.data} />
  ) : (
    <Play
      key={id}
      story={story.data}
      branch={branch}
      turns={history.data}
      switching={history.isPlaceholderData}
    />
  )
}
