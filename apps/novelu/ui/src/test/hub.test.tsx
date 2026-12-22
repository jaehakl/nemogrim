import { act, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { click, Events, fixture, type } from './fixture'

it('허브에 활성 분기, 턴 수, 리플레이와 세션을 표시한다', async () => {
  const { open, calls } = fixture()
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  open('/')
  expect(await screen.findByText('이어하기')).toHaveAttribute('href', '/stories/s')
  expect(screen.getByText('리플레이')).toHaveAttribute('href', '/stories/s/replay')
  expect(screen.getByText('2턴 · 분기 1개')).toBeInTheDocument()
  expect(await screen.findByText('GPStation 연결됨')).toBeInTheDocument()
  expect(screen.getByText('Image 대기 중')).toBeInTheDocument()
  await act(() => vi.advanceTimersByTimeAsync(60_000))
  for (const key of ['GET /health', 'GET /ai/sessions']) {
    expect(calls.filter((c) => c.key === key)).toHaveLength(1)
  }
})

it('아이디어와 모델로 초안을 만들고 수정한 외형과 첫 입력으로 생성 작업을 연다', async () => {
  const { open, body } = fixture()
  open('/')
  await screen.findByText('이어하기')
  click('빠른 시작')
  type('한 줄 아이디어', '소꿉친구의 편지')
  click('따뜻한 수채화')
  await screen.findAllByText('모델A')
  type('LLM 모델', '모델A')
  click('AI로 초안 만들기')
  await screen.findByDisplayValue('단발')
  expect(body('POST /stories/quickstart-draft')).toMatchObject({
    premise: '소꿉친구의 편지',
    llm_model: '모델A',
    style_preset: '따뜻한 수채화',
  })
  type('스토리 제목', '마지막 비')
  type('외형 앵커', '검은 단발')
  type('첫 장면 입력', '편지를 숨긴다')
  click('첫 장면 시작')
  await waitFor(() => expect(Events.latest?.url).toBe('/api/jobs/j/events'))
  expect(body('POST /stories')).toMatchObject({
    title: '마지막 비',
    auto_start_first_turn: true,
    first_turn_input: '편지를 숨긴다',
    context: { world: { title: '마지막 비' }, characters: [{ visual_anchor: '검은 단발' }] },
  })
})

it('직접 설정은 초안 요청을 건너뛴다', async () => {
  const { routes, open, body } = fixture()
  routes['GET /stories'] = []
  open('/')
  await screen.findByText('아직 저장된 이야기가 없어요')
  click('직접 설정으로 시작')
  type('한 줄 아이디어', '설원')
  click('직접 설정하기')
  click('인물 추가')
  expect(screen.getByLabelText('이름')).toBeInTheDocument()
  expect(body('POST /stories/quickstart-draft')).toBeUndefined()
})

it('설정에서 런처와 모델을 확인하고 개별 및 전체 GPU 세션을 해제한다', async () => {
  const { open, calls } = fixture()
  open('/')
  await screen.findByText('이어하기')
  click('설정')
  await screen.findByText(/컴퓨터 · online/)
  click('Image 해제')
  await screen.findByText('세션 해제 요청을 처리했습니다.')
  click('전체 GPU 세션 해제')
  await waitFor(() =>
    expect(calls.filter((c) => c.key === 'POST /ai/sessions/release').map((c) => c.body)).toEqual([
      { slot: 'image' },
      { slot: 'all' },
    ]),
  )
})
