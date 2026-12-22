import { formatDuration } from '@shared/format'
import type { ItemType } from '@shared/types'
import { api } from '../lib/api'
import { attempt, confirmAction, toast } from '../state/feedback'
import { library } from '../state/library'
import { selectedSourceRanges } from '../state/player'
import { dialogs } from './dialogs'

export const TYPE_LABEL: Record<ItemType, string> = { edit: '편집 영상', video: '원본 영상', favorite: '즐겨찾기' }

export function saveTitle(type: ItemType, id: number, title: string): void {
  attempt(() => type === 'video' ? api.updateVideo(id, { title })
    : type === 'favorite' ? api.updateFavorite(id, { title }) : api.updateEdit(id, { title }))
}

export function saveMemo(type: ItemType, id: number, memo: string): void {
  attempt(() => type === 'video' ? api.updateVideo(id, { memo })
    : type === 'favorite' ? api.updateFavorite(id, { description: memo }) : api.updateEdit(id, { memo }))
}

export function deleteWithConfirm(type: ItemType, ids: number[]): void {
  attempt(async () => {
    let body = type === 'video' ? '목록에서만 지워지고 원본 파일은 그대로 남습니다.' : '되돌릴 수 없습니다. 원본 영상은 그대로 남습니다.'
    if (type === 'video') {
      const usage = await api.videoUsage(ids)
      const affected = [usage.favorites && `즐겨찾기 ${usage.favorites}개가 함께 지워지고`, usage.edits && `편집 영상 ${usage.edits}개에서 해당 클립이 빠집니다`]
        .filter(Boolean).join(', ')
      if (affected) body += `\n\n${usage.edits ? affected : affected.replace('지워지고', '지워집니다')}.`
    }
    const ok = await confirmAction({
      title: `${TYPE_LABEL[type]} ${ids.length}개를 목록에서 지울까요?`, body, confirmLabel: '지우기', danger: true,
    })
    if (ok) await api.deleteItems(type, ids)
  })
}

/** 지정한 구간(없으면 전체)으로 즐겨찾기 작성 창을 연다. */
export function draftFavorite(): void {
  const ranges = selectedSourceRanges()
  if (!ranges.length) return
  if (ranges.length > 1) return toast('즐겨찾기는 클립 하나 안의 구간만 등록할 수 있습니다', { tone: 'error' })
  const [{ video, inMs, outMs }] = ranges
  dialogs.set({
    favorite: {
      id: null, videoId: video.id, startMs: inMs, endMs: outMs, title: `${video.title} ${formatDuration(inMs)}`, description: '',
      tags: library.get().videoById.get(video.id)?.tags ?? [],
    },
  })
}
