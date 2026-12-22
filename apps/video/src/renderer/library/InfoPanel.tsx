import type { ReactNode } from 'react'
import { FiEdit2, FiFolder, FiPlay, FiPlus, FiTrash2 } from 'react-icons/fi'
import { formatBytes, formatDate, formatDuration, formatTimestamp } from '@shared/format'
import { totalDuration } from '@shared/timeline'
import type { Favorite, ItemType, Video } from '@shared/types'
import { SavedText } from '../components/fields'
import { TagInput } from '../components/TagInput'
import { Thumb } from '../components/Thumb'
import { api } from '../lib/api'
import { useStore } from '../lib/store'
import { attempt } from '../state/feedback'
import { library } from '../state/library'
import { addToEdit, clipsFromItems, openTarget, player } from '../state/player'
import { deleteWithConfirm, saveMemo, saveTitle } from './actions'
import { dialogs } from './dialogs'

function Editable({ type, id, title, memo, tags, facts, children }: {
  type: ItemType
  id: number
  title: string
  memo: string
  tags: string[]
  facts: [string, ReactNode][]
  children?: ReactNode
}) {
  return (
    <div className="info" key={`${type}-${id}`}>
      <div className="info__main">
        <SavedText label="제목" value={title} required onSave={(value) => saveTitle(type, id, value)} />
        <TagInput tags={tags} onAdd={(add) => attempt(() => api.changeTags(type, [id], { add }))}
          onRemove={(tag) => attempt(() => api.changeTags(type, [id], { remove: [tag] }))} />
        <SavedText label={type === 'favorite' ? '설명' : '메모'} multiline placeholder={type === 'favorite' ? '설명' : '메모'} value={memo}
          onSave={(value) => saveMemo(type, id, value)} />
      </div>
      <div className="info__side">
        <dl className="facts">
          {facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
        </dl>
        {children}
      </div>
    </div>
  )
}

function FavoriteRow({ favorite, video }: { favorite: Favorite; video: Video }) {
  return (
    <li>
      <button type="button" className="favorite-row" title="이 구간 재생" onClick={() => openTarget({ type: 'favorite', id: favorite.id })}>
        <Thumb source={{ video, timeMs: favorite.startMs }} width={160} />
        <span><strong>{favorite.title}</strong><small>{formatDuration(favorite.startMs)} ~ {formatDuration(favorite.endMs)}</small></span>
      </button>
      <button type="button" className="icon-btn icon-btn--small" title="편집본에 넣기" aria-label="편집본에 넣기" onClick={() => attempt(() => addToEdit(clipsFromItems('favorite', [favorite.id])))}><FiPlus /></button>
      <button type="button" className="icon-btn icon-btn--small" title="수정" aria-label="수정" onClick={() => dialogs.set({ favorite: favorite })}><FiEdit2 /></button>
      <button type="button" className="icon-btn icon-btn--small" title="삭제" aria-label="삭제" onClick={() => deleteWithConfirm('favorite', [favorite.id])}><FiTrash2 /></button>
    </li>
  )
}

export function InfoPanel() {
  const target = useStore(player, (state) => state.target)
  const { videoById, favoriteById, editById, favorites } = useStore(library, (state) => state)
  if (!target) return <p className="empty-note">목록에서 영상을 선택하면 정보를 볼 수 있습니다.</p>

  if (target.type === 'video') {
    const video = videoById.get(target.id)
    if (!video) return null
    const own = favorites.filter((favorite) => favorite.videoId === video.id).sort((a, b) => a.startMs - b.startMs)
    return (
      <Editable key={`video-${video.id}`} type="video" id={video.id} title={video.title} memo={video.memo} tags={video.tags} facts={[
        ['파일', <button type="button" className="link" title={`${video.path}\n탐색기에서 열기`} onClick={() => attempt(() => api.revealVideo(video.id))}><FiFolder /> {video.fileName}</button>],
        ['길이', formatDuration(video.durationMs)],
        ['화면', video.width ? `${video.width}×${video.height}${video.fps ? ` · ${Number(video.fps.toFixed(2))}fps` : ''}` : '없음'],
        ['코덱', [video.videoCodec, video.audioCodec].filter(Boolean).join(' / ') || '—'],
        ['재생 방식', video.playback === 'direct' ? '원본 그대로' : '실시간 변환'],
        ['크기', formatBytes(video.sizeBytes)],
        ['추가한 날', formatDate(video.createdAt)],
      ]}>
        <h3>이 영상의 즐겨찾기 {own.length > 0 && own.length}</h3>
        {own.length
          ? <ul className="favorite-list">{own.map((favorite) => <FavoriteRow key={favorite.id} favorite={favorite} video={video} />)}</ul>
          : <p className="muted">I, O로 구간을 정하고 B를 누르면 등록됩니다.</p>}
      </Editable>
    )
  }

  if (target.type === 'favorite') {
    const favorite = favoriteById.get(target.id)
    const video = favorite && videoById.get(favorite.videoId)
    if (!favorite || !video) return null
    return (
      <Editable key={`favorite-${favorite.id}`} type="favorite" id={favorite.id} title={favorite.title} memo={favorite.description} tags={favorite.tags} facts={[
        ['원본', video.title],
        ['구간', `${formatTimestamp(favorite.startMs)} ~ ${formatTimestamp(favorite.endMs)}`],
        ['길이', formatTimestamp(favorite.endMs - favorite.startMs)],
        ['등록한 날', formatDate(favorite.createdAt)],
      ]}>
        <div className="button-row">
          <button type="button" className="btn" onClick={() => openTarget({ type: 'video', id: video.id }, { startMs: favorite.startMs })}><FiPlay /> 원본에서 보기</button>
          <button type="button" className="btn" onClick={() => dialogs.set({ favorite })}><FiEdit2 /> 구간 수정</button>
        </div>
      </Editable>
    )
  }

  const edit = editById.get(target.id)
  if (!edit) return null
  const sources = [...new Set(edit.clips.map((clip) => clip.videoId))].map((id) => videoById.get(id)).filter((video) => video !== undefined)
  return (
    <Editable key={`edit-${edit.id}`} type="edit" id={edit.id} title={edit.title} memo={edit.memo} tags={edit.tags} facts={[
      ['길이', formatDuration(totalDuration(edit.clips))],
      ['클립', `${edit.clips.length}개`],
      ['만든 날', formatDate(edit.createdAt)],
      ['수정한 날', formatDate(edit.updatedAt)],
    ]}>
      <h3>사용한 원본 {sources.length > 0 && sources.length}</h3>
      <ul className="favorite-list">
        {sources.map((video) => (
          <li key={video.id}>
            <button type="button" className="favorite-row" title="원본 재생" onClick={() => openTarget({ type: 'video', id: video.id })}>
              <Thumb source={{ video, timeMs: (video.durationMs ?? 0) * 0.1 }} width={160} /><span><strong>{video.title}</strong><small>{formatDuration(video.durationMs)}</small></span>
            </button>
          </li>
        ))}
      </ul>
    </Editable>
  )
}
