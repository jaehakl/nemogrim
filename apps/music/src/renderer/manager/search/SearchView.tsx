import { useEffect, useRef } from 'react'
import type { SearchKind } from '@shared/types'
import { api } from '../../lib/api'
import { useStore } from '../../lib/store'
import { toastError } from '../../state/feedback'
import { TracksView } from '../library/TracksView'
import { search } from '../state'

const VIEW = { type: 'search' } as const
let latest = 0

async function find(more: boolean): Promise<void> {
  const { query, kind, next, tracks } = search.get()
  if (!query.trim() || (more && !next)) return
  const request = ++latest
  search.set({ loading: true, ...(!more && { tracks: [], next: null }) })
  try {
    const page = await api.search(query.trim(), kind, more ? next! : undefined)
    if (request !== latest) return
    const known = new Set(more ? tracks.map((track) => track.id) : [])
    search.set({ tracks: [...(more ? tracks : []), ...page.tracks.filter((track) => !known.has(track.id))], next: page.next, searched: true })
  } catch (error) {
    if (request === latest) toastError(error)
  } finally {
    if (request === latest) search.set({ loading: false })
  }
}

export function SearchView() {
  const { query, kind, next, loading } = useStore(search, (state) => state)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => input.current?.focus(), [])
  return (
    <TracksView view={VIEW} title="검색" toolbar={
      <form className="search" role="search" onSubmit={(event) => {
        event.preventDefault()
        void find(false)
      }}>
        <input ref={input} className="field" value={query} placeholder="유튜브 뮤직에서 찾기" aria-label="유튜브 뮤직 검색" onChange={(event) => search.set({ query: event.target.value })} />
        <select className="field" aria-label="검색 종류" value={kind} onChange={(event) => {
          search.set({ kind: event.target.value as SearchKind })
          void find(false)
        }}>
          <option value="songs">노래</option>
          <option value="videos">동영상</option>
        </select>
        <button type="submit" className="btn btn--primary" disabled={loading || !query.trim()}>검색</button>
        {next && <button type="button" className="btn" disabled={loading} onClick={() => void find(true)}>더 보기</button>}
      </form>
    } />
  )
}
