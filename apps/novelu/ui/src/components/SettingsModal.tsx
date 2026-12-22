import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { LuRefreshCw } from 'react-icons/lu'
import { api } from '../api/client'
import type { Health, Models, Slot, SlotStatus, Story, StorySettings } from '../api/types'
import { useCatalog, useRefreshStory, useRelease, useStatus } from '../hooks/queries'
import { Field, Notice, Panel } from './Common'

const slots = ['llm', 'image'] as const
const names = { llm: 'LLM', image: 'Image' }

function slotText(status?: SlotStatus) {
  if (!status) return '확인 중'
  if (status.error) return '오류'
  return status.busy ? '사용 중' : status.open ? '대기 중' : '꺼짐'
}

function connection(health?: Health) {
  if (!health) return '연결 확인 중'
  if (health.ai_provider === 'mock') return '모의 서버'
  if (!health.gpstation_configured) return '미설정'
  return health.status === 'ok' ? '연결됨' : '연결 확인 필요'
}

export function StatusBadges() {
  const { health, sessions } = useStatus()
  return (
    <div className="badges row">
      <span>
        <i className={health.data?.status === 'ok' ? 'lit' : ''} />
        GPStation {health.error ? '연결 끊김' : connection(health.data)}
      </span>
      {slots.map((slot) => {
        const data = sessions.data?.slots[slot]
        return (
          <span key={slot} title={data?.model_last_used ?? undefined}>
            <i className={data?.open ? 'lit' : ''} />
            {names[slot]} {sessions.error ? '확인 불가' : slotText(data)}
          </span>
        )
      })}
    </div>
  )
}

export function ModelSelects({ value, change }: { value: Models; change: (models: Models) => void }) {
  const { data, error } = useCatalog()
  return (
    <>
      <div className="columns">
        {slots.map((slot) => {
          const group = data?.[slot === 'llm' ? 'llm' : 'qwen_image']
          const key = slot === 'llm' ? 'llm_model' : 'image_model'
          const selected = value[key]
          const options = new Set(group?.models.map((m) => m.name))
          if (selected) options.add(selected)
          return (
            <label key={key}>
              {names[slot]} 모델
              <select
                value={selected ?? ''}
                onChange={(e) => change({ ...value, [key]: e.target.value || null })}
              >
                <option value="">
                  서버 기본 모델 {group?.default_model && '· ' + group.default_model}
                </option>
                {[...options].map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
          )
        })}
      </div>
      <Notice error={error ?? data?.error} />
    </>
  )
}

function Preferences({
  settings,
  change,
}: {
  settings: StorySettings
  change: (value: StorySettings) => void
}) {
  const size = settings.width && settings.height ? settings.width + 'x' + settings.height : ''
  const sizes = new Set(['1280x736', '1024x576', '1536x864'])
  if (size) sizes.add(size)
  return (
    <section className="stack">
      <h3>스토리 설정</h3>
      <ModelSelects value={settings} change={(models) => change({ ...settings, ...models })} />
      <div className="columns">
        <label>
          그림 크기
          <select
            value={size}
            onChange={(e) => {
              const [w, h] = e.target.value.split('x')
              change({ ...settings, width: Number(w) || null, height: Number(h) || null })
            }}
          >
            <option value="">서버 기본값</option>
            {[...sizes].map((s) => (
              <option key={s} value={s}>
                {s.replace('x', ' × ')}
              </option>
            ))}
          </select>
        </label>
        <label>
          장면 전환
          <select
            value={settings.display_mode}
            onChange={(e) =>
              change({ ...settings, display_mode: e.target.value as StorySettings['display_mode'] })
            }
          >
            <option value="complete">완성 컷 전환</option>
            <option value="text_first">텍스트 먼저 보기</option>
          </select>
        </label>
        <label>
          장면 호흡
          <select
            value={settings.scene_length}
            onChange={(e) =>
              change({ ...settings, scene_length: e.target.value as StorySettings['scene_length'] })
            }
          >
            <option value="short">짧게</option>
            <option value="normal">보통</option>
            <option value="long">길게</option>
          </select>
        </label>
        <Field
          label="문체"
          value={settings.writing_style}
          placeholder="예) 차분한 1인칭 시점"
          onChange={(writing_style) => change({ ...settings, writing_style })}
        />
        <label>
          CFG 스케일 (제외 프롬프트)
          <input
            type="number"
            min={1}
            max={20}
            step={0.5}
            placeholder="기본값 (1.0)"
            value={settings.true_cfg_scale ?? ''}
            onChange={(e) => {
              const raw = e.target.value.trim()
              const parsed = raw ? Number(raw) : null
              change({
                ...settings,
                true_cfg_scale: parsed !== null && Number.isFinite(parsed) ? parsed : null,
              })
            }}
          />
        </label>
      </div>
    </section>
  )
}

export function SettingsModal({ story, close }: { story?: Story; close: () => void }) {
  const client = useQueryClient()
  const { health, sessions } = useStatus()
  const catalog = useCatalog()
  const release = useRelease()
  const [settings, change] = useState(story?.settings)
  const refreshStory = useRefreshStory(story?.id ?? '')
  const refresh = useMutation({
    mutationFn: api.refresh,
    onSuccess: (data) => {
      client.setQueryData(['catalog'], data)
      void health.refetch()
    },
  })
  const save = useMutation({
    mutationFn: () => api.update(story!.id, { settings }),
    onSuccess: async () => {
      await refreshStory()
      close()
    },
  })
  const busy = (slot: Slot) => sessions.data?.slots[slot].busy
  const dirty =
    !!story && !!settings && JSON.stringify(settings) !== JSON.stringify(story.settings)
  return (
    <Panel
      title="로컬 AI 및 감상 설정"
      onClose={close}
      footer={
        story && (
          <>
            <Notice error={save.error} />
            {dirty && <small>저장하지 않은 변경 사항이 있습니다.</small>}
            <button className="primary push" disabled={save.isPending} onClick={() => save.mutate()}>
              설정 저장
            </button>
          </>
        )
      }
    >
      {settings && <Preferences settings={settings} change={change} />}
      <section className="card stack">
        <div className="row wrap">
          <h3>GPStation · {connection(health.data)}</h3>
          <button className="push" disabled={refresh.isPending} onClick={() => refresh.mutate()}>
            <LuRefreshCw />
            {refresh.isPending ? '새로고침 중…' : '카탈로그 새로고침'}
          </button>
        </div>
        <Notice error={health.error ?? refresh.error ?? catalog.error ?? catalog.data?.error} />
        {health.data && (
          <small>
            온라인 런처 {health.data.launchers_online}대 · AI 워커{' '}
            {health.data.ai_worker_available ? '사용 가능' : '오프라인'} · DB{' '}
            {health.data.db_ok ? '정상' : '오류'}
          </small>
        )}
        {catalog.data?.launchers.map((l, i) => (
          <div key={i}>
            {String(l.name ?? l.launcher_name ?? l.launcher_id ?? l.id ?? '런처')} ·{' '}
            {String(l.status ?? '상태 미확인')}
          </div>
        ))}
        {catalog.isPending && <small>모델을 찾는 중…</small>}
        {catalog.data &&
          (['llm', 'qwen_image'] as const).map((k) => (
            <div key={k}>
              <b>{k}</b> {catalog.data[k].models.map((m) => m.name).join(' · ') || '모델 없음'}
            </div>
          ))}
      </section>
      <section className="stack">
        <h3>GPU 세션</h3>
        <small>
          {!sessions.data
            ? '세션 확인 중…'
            : sessions.data.keep_warm_sessions
              ? '유휴 세션 유지 · ' + sessions.data.idle_ttl_seconds + '초'
              : '사용 후 세션 자동 해제'}
        </small>
        {slots.map((slot) => {
          const state = sessions.data?.slots[slot]
          return (
            <div className="row card" key={slot}>
              <div>
                <b>
                  {names[slot]} · {slotText(state)}
                </b>
                <br />
                <small>{state?.error || state?.model_last_used}</small>
              </div>
              <button
                className="push"
                disabled={release.isPending || busy(slot) || !state?.open}
                onClick={() => release.mutate(slot)}
              >
                {names[slot]} 해제
              </button>
            </div>
          )
        })}
        <Notice error={sessions.error ?? release.error} />
        {release.isSuccess && <small role="status">세션 해제 요청을 처리했습니다.</small>}
        <button disabled={release.isPending || slots.some(busy)} onClick={() => release.mutate('all')}>
          전체 GPU 세션 해제
        </button>
      </section>
    </Panel>
  )
}
