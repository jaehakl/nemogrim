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
