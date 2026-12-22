import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { button, click, Events, fixture, key, type } from './fixture'
import { imageUrl } from '../lib/story'

it('지문에서 대사로 이동하고 UI를 숨긴 후 마지막 비트에서 입력에 집중한다', async () => {
  fixture().open()
  await screen.findByText('비가 내렸다.')
  expect(screen.queryByText('서연')).toBeNull()
  expect(screen.queryByRole('textbox')).toBeNull()
  key('ArrowRight')
  expect(screen.getByText('서연')).toBeInTheDocument()
  expect(screen.getByText('나직하게')).toBeInTheDocument()
  expect(screen.getByText('“기억해?”')).toBeInTheDocument()
  key('h')
  expect(screen.queryByText('서연')).toBeNull()
  expect(screen.queryByText('허브')).toBeNull()
  key('Escape')
  expect(screen.getByText('비트 2 / 3')).toBeInTheDocument()
  key('ArrowLeft')
  key(' ')
  key('Enter')
  const field = screen.getByRole('textbox', { name: '다음 장면 입력' })
  fireEvent.keyDown(field, { key: 'ArrowLeft' })
  fireEvent.keyDown(field, { key: 'l' })
  expect(screen.getByText('비트 3 / 3')).toBeInTheDocument()
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.contextMenu(screen.getByRole('main'))
  expect(screen.queryByRole('textbox')).toBeNull()
})

it('자동 진행은 로그를 열면 멈추고 닫으면 재개된다', async () => {
  fixture().open()
  await screen.findByText('비가 내렸다.')
  vi.useFakeTimers()
  key('a')
  key('l')
  act(() => vi.advanceTimersByTime(7000))
  expect(screen.getByText('비트 1 / 3')).toBeInTheDocument()
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'l' })
  act(() => vi.advanceTimersByTime(2300))
  expect(screen.getByText('비트 2 / 3')).toBeInTheDocument()
  act(() => vi.advanceTimersByTime(2300))
  expect(button('자동 진행')).toHaveAttribute('aria-pressed', 'false')
})

async function generate(mode: 'complete' | 'text_first' = 'complete') {
  const app = fixture()
  app.story.settings.display_mode = mode
  app.open()
  await screen.findByText('비가 내렸다.')
  click('입력 열기')
  type('다음 장면 입력', '  창문을 연다.  ')
  click('전송')
  await screen.findByText('장면을 구상하는 중…')
  const stream = Events.latest!
  const beats = [{ ...app.head.beats[0], id: 'new', turn_id: 't3', text_ko: '바람이 분다.' }]
  stream.send('llm_scene_ready', { beats })
  stream.send('stage_changed', { stage: 'image' })
  stream.send('image_progress', { step: 2, total_steps: 8 })
  return { ...app, stream, beats }
}

it('완성 컷 전환에서는 그림을 기다리고 취소 시 공백까지 원문 그대로 돌려준다', async () => {
  const { stream, body, calls } = await generate()
  expect(calls.filter((c) => c.key === 'GET /stories/s')).toHaveLength(1)
  expect(body('POST /stories/s/turns')).toMatchObject({
    user_input: '  창문을 연다.  ',
    is_auto_continue: false,
  })
  expect(screen.getByText(/장면을 그리는 중/)).toBeInTheDocument()
  expect(screen.getByText('(2 / 8)')).toBeInTheDocument()
  expect(screen.queryByText('바람이 분다.')).toBeNull()
  click('취소')
  await waitFor(() => expect(calls.some((c) => c.key === 'POST /jobs/j/cancel')).toBe(true))
  expect(await screen.findByRole('textbox')).toHaveValue('  창문을 연다.  ')
  expect(stream.close).toHaveBeenCalled()
  type('다음 장면 입력', '닫는다')
  expect(screen.getByRole('textbox')).toHaveValue('닫는다')
})

it('텍스트 우선 전환은 장면을 먼저 읽고 이미지 완료 후 갱신된 이력을 쓴다', async () => {
  const { routes, turns, stream, head, beats } = await generate('text_first')
  expect(screen.getByText('바람이 분다.')).toBeInTheDocument()
  const third = { ...head, id: 't3', beats, turn_index: 3, image_url: '/api/media/turns/t3/image' }
  routes['GET /branches/b/turns'] = [...turns, third]
  stream.send('image_ready', third)
  stream.send('job_completed', { status: 'completed' })
  await screen.findByText('턴 #3')
  expect(await screen.findByRole('textbox')).toBeInTheDocument()
  expect(imageUrl(third)).toBe('/api/media/turns/t3/image?v=j')
  expect(screen.getByText('바람이 분다.')).toBeInTheDocument()
})

it('이미지 실패 시 이미 만든 대사를 유지하고 재생성할 수 있다', async () => {
  const { routes, turns, stream, head, beats } = await generate()
  routes['GET /branches/b/turns'] = [
    ...turns,
    {
      ...head,
      id: 't3',
      beats,
      turn_index: 3,
      image_url: null,
      status: 'partial_failed',
      image_status: 'failed',
    },
  ]
  routes['POST /turns/t3/regenerate-image'] = { job_id: 'retry', turn_id: 't3' }
  stream.send('job_failed', { error: '그림 생성 실패' })
  await screen.findByText('바람이 분다.')
  click('그림 다시 생성')
  await waitFor(() => expect(Events.latest?.url).toBe('/api/jobs/retry/events'))
})

it('서버에서 보낸 취소 이벤트도 입력을 복원한다', async () => {
  const { stream } = await generate()
  stream.send('job_cancelled', { status: 'cancelled' })
  expect(await screen.findByRole('textbox')).toHaveValue('  창문을 연다.  ')
})

it('리플레이에서 입력과 편집 없이 장면을 이동한다', async () => {
  fixture().open('/stories/s/replay')
  await screen.findByText('첫 만남이었다.')
  expect(screen.getByText('플레이 모드로 돌아가기')).toHaveAttribute('href', '/stories/s')
  key('ArrowRight')
  expect(screen.getByText('비가 내렸다.')).toBeInTheDocument()
  type('자동 진행 속도', '1.6')
  type('턴 이동', '1')
  expect(screen.getByText('첫 만남이었다.')).toBeInTheDocument()
  key('c')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.queryByText('컨텍스트')).toBeNull()
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(screen.queryByText('비트 수정')).toBeNull()
})

it('SSE가 닫히면 작업 조회로 종료를 확인하고 입력을 복원한다', async () => {
  const { routes, stream, calls } = await generate()
  routes['GET /jobs/j'] = { status: 'cancelled', stage: 'cancelled' }
  vi.useFakeTimers()
  act(() => {
    stream.readyState = Events.CLOSED
    stream.onerror?.()
  })
  expect(screen.getByText('연결 복구 중…')).toBeInTheDocument()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1100)
  })
  vi.useRealTimers()
  expect(calls.some((c) => c.key === 'GET /jobs/j')).toBe(true)
  expect(await screen.findByRole('textbox')).toHaveValue('  창문을 연다.  ')
})

it('첫 턴 SSE가 진행되는 동안 이력을 폴링하지 않고 종료 시 한 번 갱신한다', async () => {
  const { open, calls, head, routes } = fixture()
  const history = 'GET /branches/b/turns'
  routes[history] = [{ ...head, status: 'generating', beats: [] }]
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  sessionStorage.setItem(
    'novelu-job-s',
    JSON.stringify({ job_id: 'j', turn_id: 't2', branch_id: 'b', kind: 'turn', input: '달려간다.' }),
  )
  open()
  await screen.findByText('장면을 구상하는 중…')
  expect(Events.latest?.url).toBe('/api/jobs/j/events')
  await act(() => vi.advanceTimersByTimeAsync(50_000))
  expect(calls.filter((c) => c.key === history)).toHaveLength(1)
  routes[history] = [head]
  Events.latest!.send('job_cancelled')
  expect(await screen.findByRole('textbox')).toHaveValue('달려간다.')
  expect(sessionStorage.getItem('novelu-job-s')).toBeNull()
  expect(calls.filter((c) => c.key === history)).toHaveLength(2)
})

it('이 탭에 SSE가 없으면 생성 중인 이력을 5초 후 다시 확인한다', async () => {
  const { open, calls, head, routes } = fixture()
  const history = 'GET /branches/b/turns'
  routes[history] = [{ ...head, status: 'generating', beats: [] }]
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  open()
  await screen.findByText('장면을 구상하는 중…')
  expect(Events.latest).toBeUndefined()
  routes[history] = [head]
  await act(() => vi.advanceTimersByTimeAsync(4999))
  expect(calls.filter((c) => c.key === history)).toHaveLength(1)
  await act(() => vi.advanceTimersByTimeAsync(1))
  await screen.findByText('비가 내렸다.')
  await act(() => vi.advanceTimersByTimeAsync(10_000))
  expect(calls.filter((c) => c.key === history)).toHaveLength(2)
})

it('초기 설정만 있는 스토리는 0턴의 컨텍스트를 불러오고 빈 입력으로 이어간다', async () => {
  const { open, routes, head, body, branch } = fixture()
  branch.head_turn_id = 'root'
  routes['GET /branches/b/turns'] = []
  routes['GET /turns/root'] = {
    ...head,
    id: 'root',
    turn_index: 0,
    beats: [],
    image_url: null,
    user_input: '',
  }
  open()
  await screen.findByText('턴 #0')
  expect(screen.getByRole('textbox')).toHaveValue('')
  click('계속 진행')
  await waitFor(() =>
    expect(body('POST /stories/s/turns')).toEqual({ branch_id: 'b', is_auto_continue: true, user_input: '' }),
  )
})

it('리플레이에서 이전 턴의 마지막 비트로 돌아가고 탐색 막대는 첫 비트로 이동한다', async () => {
  const { open, routes, head, past } = fixture()
  routes['GET /branches/b/replay'] = [head, past]
  open('/stories/s/replay')
  await screen.findByText('비가 내렸다.')
  type('턴 이동', '2')
  key('ArrowLeft')
  expect(screen.getByText('기차가 떠났다.')).toBeInTheDocument()
  type('턴 이동', '2')
  type('턴 이동', '1')
  expect(screen.getByText('비가 내렸다.')).toBeInTheDocument()
})
