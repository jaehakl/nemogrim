import { useId, useMemo, useState } from 'react'
import { FiX } from 'react-icons/fi'
import { useStore } from '../lib/store'
import { library } from '../state/library'

function useAllTags(): string[] {
  const videos = useStore(library, (state) => state.videos)
  const favorites = useStore(library, (state) => state.favorites)
  const edits = useStore(library, (state) => state.edits)
  return useMemo(
    () => [...new Set([...videos, ...favorites, ...edits].flatMap((item) => item.tags))].sort((a, b) => a.localeCompare(b, 'ko')),
    [videos, favorites, edits])
}

export function TagInput({ tags, onAdd, onRemove, placeholder = '태그 추가 후 Enter' }: {
  tags: string[]
  onAdd: (tags: string[]) => void
  onRemove: (tag: string) => void
  placeholder?: string
}) {
  const [text, setText] = useState('')
  const listId = useId()
  const all = useAllTags()

  function submit() {
    const names = text.split(',').map((name) => name.trim().replace(/^#+/, '')).filter((name) => name && !tags.includes(name))
    if (names.length) onAdd([...new Set(names)])
    setText('')
  }

  return (
    <div className="tag-input">
      {tags.map((tag) => (
        <span key={tag} className="tag">
          {tag}
          <button type="button" aria-label={`${tag} 태그 삭제`} onClick={() => onRemove(tag)}><FiX /></button>
        </span>
      ))}
      <input
        value={text} list={listId} placeholder={placeholder} aria-label="태그 추가"
        onChange={(event) => setText(event.target.value)}
        onBlur={submit}
        onKeyDown={(event) => {
          // 한글 조합 중의 Enter는 글자를 확정하는 키다.
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Enter' || event.key === ',') {
            event.preventDefault()
            submit()
          } else if (event.key === 'Backspace' && !text && tags.length) {
            onRemove(tags.at(-1)!)
          }
        }}
      />
      <datalist id={listId}>{all.filter((tag) => !tags.includes(tag)).map((tag) => <option key={tag} value={tag} />)}</datalist>
    </div>
  )
}
