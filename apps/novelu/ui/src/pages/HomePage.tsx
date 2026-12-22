import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import {
  LuBookOpen,
  LuFeather,
  LuGitBranch,
  LuLibrary,
  LuPlay,
  LuRotateCcw,
  LuSettings2,
  LuSparkles,
  LuTrash2,
} from 'react-icons/lu'
import { api } from '../api/client'
import type { HubEntry } from '../api/types'
import { Notice, Panel } from '../components/Common'
import { Nightscape } from '../components/Nightscape'
import { QuickStartModal } from '../components/QuickStartModal'
import { SettingsModal, StatusBadges } from '../components/SettingsModal'
import { hubKey, storyKey } from '../hooks/queries'
import { imageUrl } from '../lib/story'

function Cover({ story }: { story?: HubEntry }) {
  const url = imageUrl(story?.latest_turn) || story?.thumbnail_url
  return url ? <img src={url} alt="" /> : <Nightscape />
}

export function HomePage() {
  const client = useQueryClient()
  const stories = useQuery({
    queryKey: hubKey,
    queryFn: api.hub,
    staleTime: 0,
    refetchInterval: (q) =>
      q.state.error || q.state.data?.some((s) => s.latest_turn?.status === 'generating') ? 5000 : false,
  })
  const recent = stories.data?.[0]
  const [modal, open] = useState<'quick' | 'custom' | 'settings'>()
  const [selected, select] = useState<HubEntry>()
  const remove = useMutation({
    mutationFn: api.remove,
    onSuccess: async (_, id) => {
      client.removeQueries({ queryKey: storyKey(id) })
      await client.invalidateQueries({ queryKey: hubKey })
      select(undefined)
    },
  })
  const starts = (
    <>
      <button className="primary" onClick={() => open('quick')}>
        <LuSparkles />
        빠른 시작
      </button>
      <button onClick={() => open('custom')}>
        <LuFeather />
        직접 설정으로 시작
      </button>
    </>
  )
  return (
    <main className="hub">
      <header className="mast row">
        <h1 className="row">
          <span className="emblem">
            <LuBookOpen />
            <LuSparkles />
          </span>
          Novelu
        </h1>
        <StatusBadges />
        <button className="ghost" onClick={() => open('settings')}>
          <LuSettings2 />
          설정
        </button>
      </header>
      <section className="hero">
        <Cover story={recent} />
        <div className="intro stack">
          <div className="kicker">{recent ? '이어하던 이야기' : '프롤로그'}</div>
          {recent ? (
            <>
              <h2>{recent.title}</h2>
              <small className="row">
                <LuGitBranch />
                {recent.active_branch_name} · 턴 #{recent.latest_turn?.turn_index ?? 0}
              </small>
              <p>{recent.latest_turn?.summary || recent.premise}</p>
              <div className="row">
                <Link className="button primary" to={'/stories/' + recent.id}>
                  <LuPlay />
                  이어하기
                </Link>
              </div>
            </>
          ) : (
            <>
              <h2>
                한 줄에서 시작되는
                <br />
                나만의 비주얼 노벨
              </h2>
              <p>당신이 건넨 한 문장이 그림과 대사가 되어 펼쳐집니다.</p>
              <div className="row wrap">{starts}</div>
            </>
          )}
        </div>
      </section>
      <div className="row library-title wrap">
        <h2 className="row">
          <LuLibrary />
          스토리 라이브러리 <small>{stories.data?.length ?? 0}</small>
        </h2>
        {recent && <div className="row wrap push">{starts}</div>}
      </div>
      <Notice error={stories.error} />
      {stories.isPending && <p role="status">이야기를 불러오는 중…</p>}
      {stories.data?.length === 0 && (
        <section className="empty">
          <span className="emblem">
            <LuBookOpen />
            <LuSparkles />
          </span>
          <h3>아직 저장된 이야기가 없어요</h3>
          <p>첫 장면을 시작하면 이곳에서 언제든 이어갈 수 있어요.</p>
        </section>
      )}
      <div className="library">
        {stories.data?.map((s) => (
          <article key={s.id}>
            <Link to={'/stories/' + s.id}>
              <div className="cover">
                <Cover story={s} />
              </div>
              <h3>{s.title}</h3>
              <small>
                {s.turn_count}턴 · 분기 {s.branch_count}개
              </small>
            </Link>
            <div className="row">
              <Link className="button ghost" to={'/stories/' + s.id + '/replay'}>
                <LuRotateCcw />
                리플레이
              </Link>
              <button
                className="icon push"
                aria-label={s.title + ' 삭제'}
                onClick={() => {
                  remove.reset()
                  select(s)
                }}
              >
                <LuTrash2 />
              </button>
            </div>
          </article>
        ))}
      </div>
      {selected && (
        <Panel title="스토리 삭제" onClose={() => select(undefined)}>
          <p>『{selected.title}』의 모든 분기와 그림이 사라집니다. 삭제할까요?</p>
          <Notice error={remove.error} />
          <div className="row">
            <button className="push" onClick={() => select(undefined)}>
              취소
            </button>
            <button className="danger" disabled={remove.isPending} onClick={() => remove.mutate(selected.id)}>
              삭제
            </button>
          </div>
        </Panel>
      )}
      {modal === 'settings' ? (
        <SettingsModal close={() => open(undefined)} />
      ) : (
        modal && <QuickStartModal custom={modal === 'custom'} close={() => open(undefined)} />
      )}
    </main>
  )
}
