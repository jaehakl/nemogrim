import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import { button, click, Events, fixture, key, type } from './fixture'

async function log() {
  const app = fixture()
  app.open()
  await screen.findByText('비가 내렸다.')
  click('로그')
  return app
}

it('로그에서 화자, 대사와 말투를 수정하고 기존 화자 ID를 분리한다', async () => {
  const { body } = await log()
  const panel = within(screen.getByRole('dialog'))
  expect(panel.getByText('첫 만남이었다.')).toBeInTheDocument()
  expect(panel.getByText('둘이 만난다')).toBeInTheDocument()
  fireEvent.click(panel.getAllByRole('button', { name: '비트 수정' })[2])
  type('화자', '역무원')
  type('본문', '안녕하세요.')
  type('말투', '활기차게')
  click('비트 저장')
  await waitFor(() =>
    expect(body('PATCH /beats/d')).toEqual({
      kind: 'dialogue',
      text_ko: '안녕하세요.',
      speaker_id: null,
      speaker_name: '역무원',
      delivery_cue_ko: '활기차게',
    }),
  )
})

it('로그에서 과거 그림 프롬프트를 저장한 뒤 해당 턴의 재생성 진행을 추적한다', async () => {
  const { calls, body } = await log()
  const card = within(screen.getByText('만남').closest('section')!)
  fireEvent.click(card.getByText('그림 프롬프트 보기·수정'))
  fireEvent.change(card.getByLabelText('그림 프롬프트'), { target: { value: 'mist' } })
  fireEvent.click(card.getByText('그림 재생성'))
  await waitFor(() => expect(Events.latest?.url).toBe('/api/jobs/img/events'))
  expect(body('PATCH /turns/t1')).toEqual({ image_prompt: 'mist', negative_prompt: 'text' })
  expect(calls.filter((c) => c.key.includes('/turns/t1')).map((c) => c.key)).toEqual([
    'PATCH /turns/t1',
    'POST /turns/t1/regenerate-image',
  ])
  Events.latest!.send('image_progress', { step: 1, total_steps: 10 })
  expect(screen.getByText('(1 / 10)')).toBeInTheDocument()
})

it('과거 턴 ID로 새 분기를 만들고 완료 시 새 이력으로 이동한다', async () => {
  const { body, routes, story, branch, past, head } = await log()
  const fork = { ...branch, id: 'fork', name: '다른 길', head_turn_id: 't3' }
  routes['POST /stories/s/turns'] = { job_id: 'fork-job', turn_id: 't3', branch_id: 'fork' }
  routes['GET /stories/s'] = { ...story, active_branch_id: 'fork', branches: [branch, fork] }
  routes['GET /branches/fork/turns'] = [
    past,
    { ...head, id: 't3', beats: [{ ...head.beats[0], id: 'new', text_ko: '편지를 접었다.' }] },
  ]
  click('여기서 분기하기')
  type('새 분기의 첫 입력', '편지를 숨긴다')
  click('분기 시작')
  await waitFor(() => expect(Events.latest?.url).toBe('/api/jobs/fork-job/events'))
  expect(body('POST /stories/s/turns')).toMatchObject({
    from_turn_id: 't1',
    user_input: '편지를 숨긴다',
    branch_id: 'b',
  })
  Events.latest!.send('job_completed')
  await screen.findByText('다른 길')
  expect(await screen.findByText('편지를 접었다.')).toBeInTheDocument()
})

it('컨텍스트 다섯 탭에서 변경 내역을 확인하고 잠금, 승격, 사실과 관계를 저장한다', async () => {
  const { open, body } = fixture()
  open()
  await screen.findByText('비가 내렸다.')
  key('c')
  // Ctrl+C must not trigger the single-key 'c' drawer close/save shortcut.
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'c', ctrlKey: true })
  expect(screen.getByRole('dialog')).toBeInTheDocument()
  expect(screen.getByText('방금 변경됨')).toHaveAttribute('title', '역 → 승강장')
  type('장소', '기차 안')
  click('등장인물')
  expect(button('외형 앵커 잠금')).toHaveAttribute('aria-pressed', 'true')
  click('외형 앵커 잠금')
  click('성격 잠금')
  click('정식 인물로 승격')
  click('인물 추가')
  fireEvent.change(screen.getAllByLabelText('이름')[1], { target: { value: '지훈' } })
  click('관계')
  click('관계 추가')
  type('관계 이름', '친구')
  click('관계 잠금')
  click('기억·사실')
  click('핵심 사실 추가')
  type('핵심 사실', '열쇠는 하나다.')
  click('핵심 사실 잠금')
  click('세계관·화풍')
  click('화풍 앵커 잠금')
  click('규칙 추가')
  type('규칙', '마법 금지')
  click('규칙 잠금')
  click('현재 장면')
  click('지훈')
  click('컨텍스트 저장')
  await waitFor(() =>
    expect(body('PATCH /turns/t2/context')).toMatchObject({
      context: {
        current_scene: { location: '기차 안', present_character_ids: [expect.any(String)] },
        characters: [
          { is_temporary: false, visual_anchor_pinned: false, pinned_fields: ['personality'] },
          { name: '지훈' },
        ],
        relationships: [{ label: '친구', pinned: true }],
        memory: { facts: [{ text: '열쇠는 하나다.', pinned: true }] },
        world: { style_anchor_pinned: false, rules: [{ text: '마법 금지', pinned: true }] },
      },
    }),
  )
  expect(await screen.findByText('컨텍스트를 저장했습니다.')).toBeInTheDocument()
})

it('분기 이름과 활성 분기를 각각 올바른 경로에 보낸다', async () => {
  const { open, routes, branch, head, past, body } = fixture()
  const fork = { ...branch, name: '새 분기', id: 'b2', head_turn_id: 'alt' }
  routes['GET /stories/s/branches'] = {
    branches: [branch, fork],
    active_branch_id: 'b',
    nodes: [
      { ...past, parent_turn_id: null },
      head,
      { ...head, id: 'alt', branch_id: 'b2', summary: '두 번째 길' },
    ],
  }
  routes['PATCH /branches/b2'] = fork
  open()
  await screen.findByText('비가 내렸다.')
  click('분기')
  await screen.findByText('두 번째 길')
  click('새 분기 이름 변경')
  type('분기 이름', '기차')
  click('이름 저장')
  await waitFor(() => expect(body('PATCH /branches/b2')).toEqual({ name: '기차' }))
  await screen.findByText('이 분기로 전환')
  click('이 분기로 전환')
  await waitFor(() => expect(body('PATCH /stories/s')).toEqual({ active_branch_id: 'b2' }))
})

it('스토리 설정에서 텍스트 우선 전환과 해상도, 호흡, 문체를 저장한다', async () => {
  const { open, body } = fixture()
  open()
  await screen.findByText('비가 내렸다.')
  click('메뉴')
  click('설정')
  type('장면 전환', 'text_first')
  type('그림 크기', '1536x864')
  type('장면 호흡', 'long')
  type('문체', '서정적')
  click('설정 저장')
  await waitFor(() =>
    expect(body('PATCH /stories/s')).toMatchObject({
      settings: {
        display_mode: 'text_first',
        width: 1536,
        height: 864,
        scene_length: 'long',
        writing_style: '서정적',
      },
    }),
  )
})
