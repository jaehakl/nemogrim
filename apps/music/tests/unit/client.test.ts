import { expect, test, vi } from 'vitest'
import { YoutubeClient } from '../../src/main/youtube/client'

const shelf = { contents: { sectionListRenderer: { contents: [{ musicPlaylistShelfRenderer: { contentsReorderable: true } }] } } }

function client(responses: unknown[]) {
  const execute = vi.fn(async () => ({ success: true, status_code: 200, data: responses.length > 1 ? responses.shift() : responses[0] }))
  const target = new YoutubeClient(async () => '', 0)
  Object.assign(target, { connect: async () => ({ actions: { execute } }) })
  return { target, execute }
}

test('방금 만든 목록은 준비될 때까지 다시 읽는다', async () => {
  const { target, execute } = client([{ microformat: {} }, { microformat: {} }, shelf])
  expect(await target.content('PL1')).toEqual({ reorderable: true, entries: [] })
  expect(execute).toHaveBeenCalledTimes(3)
})

test('끝내 내용이 없으면 빈 목록으로 보지 않고 실패한다', async () => {
  await expect(client([{ microformat: {} }]).target.content('PL1')).rejects.toThrow('읽지 못했습니다')
})

test('홈은 여러 쪽을 이어 읽고 맞춤 믹스를 앞에 둔다', async () => {
  const page = (id: string, next?: string) => ({
    contents: [{ musicCarouselShelfRenderer: {
      header: { musicCarouselShelfBasicHeaderRenderer: { title: { runs: [{ text: id }] } } },
      contents: [{ musicTwoRowItemRenderer: { title: { runs: [{ text: id }] }, navigationEndpoint: { browseEndpoint: { browseId: `VL${id}` } } } }],
    } }],
    ...(next && { continuations: [{ nextContinuationData: { continuation: next } }] }),
  })
  const { target, execute } = client([
    { contents: { sectionListRenderer: page('PL1', 'A') } }, { continuationContents: { sectionListContinuation: page('PL2', 'B') } }, { continuationContents: { sectionListContinuation: page('RDTMAK1') } },
  ])
  expect((await target.home('운동')).sections.map((section) => section.title)).toEqual(['RDTMAK1', 'PL1', 'PL2'])
  expect(execute.mock.calls.map((call) => (call as unknown[])[1])).toMatchObject([{ browseId: 'FEmusic_home', params: '운동' }, { continuation: 'A' }, { continuation: 'B' }])
})

test('읽을 수 없는 추천 응답은 빈 결과로 보지 않는다', async () => {
  await expect(client([{ contents: {} }]).target.upNext({ videoId: 'a' })).rejects.toThrow('읽지 못했습니다')
  await expect(client([{ contents: {} }]).target.home()).rejects.toThrow('읽지 못했습니다')
})
