import { useCallback, useDeferredValue, useEffect, useMemo, useState, type ReactNode } from 'react'
import { FiFilter, FiX } from 'react-icons/fi'
import { formatSpan } from '@shared/format'
import { isComplete } from '@shared/rules'
import type { Sort, SortKey } from '@shared/types'
import { Menu, MenuButton, type MenuEntry } from '../../components/Menu'
import { api } from '../../lib/api'
import { isTyping } from '../../lib/keyboard'
import { usePreference } from '../../lib/preferences'
import { useStore } from '../../lib/store'
import { attempt, feedback, toast, working } from '../../state/feedback'
import { account, library } from '../../state/library'
import { player, windows } from '../../state/player'
import { deletePlaylist, edit, importTakeout, newPlaylist, removeTracks, renamePlaylist, startRadio, undo } from '../actions'
import { ConditionEditor } from '../rules/ConditionEditor'
import { search, ui, type View } from '../state'
import { arrangeRows, buildRows, defaultSort, DESCENDING_FIRST, NO_FILTER, SORT_KEYS, SORT_LABEL, sortPreference, type Row } from './rows'
import { TrackTable } from './TrackTable'

const NONE: ReadonlySet<string> = new Set()
const EMPTY: Record<View['type'], string> = {
  all: '아직 곡이 없습니다', search: '', queue: '대기열이 비어 있습니다', playlist: '빈 재생목록입니다', smart: '조건에 맞는 곡이 없습니다', stats: '', history: '아직 들은 곡이 없습니다',
}

export function TracksView({ view, title, toolbar }: { view: View; title: string; toolbar?: ReactNode }) {
  const data = useStore(library, (state) => state)
  const queue = useStore(player, (state) => state.queue)
  const currentKey = useStore(player, (state) => state.currentKey)
  const found = useStore(search, (state) => state)
  const busy = useStore(feedback, (state) => state.busy > 0)
  const online = useStore(account, (state) => state.status === 'ready')
  const [savedSort, setSort] = usePreference<Sort>(sortPreference(view), defaultSort(view))
  const [filter, setFilter] = useState(NO_FILTER)
  const [filterOpen, setFilterOpen] = useState(false)
  const [selected, setSelected] = useState(NONE)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])

  const playlist = view.type === 'playlist' ? data.playlistById.get(view.id) ?? null : null
  const hasPosition = view.type !== 'all'
  const sort = savedSort
  const deferred = useDeferredValue(filter)
  const all = useMemo(() => buildRows(view, data, queue, found.tracks), [view, data, queue, found.tracks])
  const rows = useMemo(() => arrangeRows(all, deferred, sort, data), [all, deferred, sort, data])
  const picked = useMemo(() => rows.filter((row) => selected.has(row.key)), [rows, selected])
  const filtering = filter.query.trim() !== '' || filter.conditions.some(isComplete)
  const plain = sort.key === 'position' && !sort.descending && !filtering
  const editable = Boolean(playlist?.editable) && online
  const reorderable = view.type === 'queue' ? plain : editable && Boolean(playlist?.reorderable) && plain
  const trackId = queue.find((item) => item.key === currentKey)?.track.id ?? null
  const activeKey = view.type === 'queue' ? String(currentKey) : rows.find((row) => row.track.id === trackId)?.key ?? null

  const ids = (list: Row[]) => list.map((row) => row.track.id)
  const keys = (list: Row[]) => list.map((row) => row.key)
  const total = picked.length > 1 ? picked : rows

  function open(row: Row) {
    if (view.type === 'queue') return attempt(() => api.playKey(Number(row.key)))
    // 재생할 수 없는 곡은 대기열에 넣지 않는다.
    const playable = rows.filter((item) => item.track.available)
    const index = playable.indexOf(row)
    if (index < 0) return toast('재생할 수 없는 곡입니다', { tone: 'error' })
    attempt(() => api.playTracks(ids(playable), index))
  }
  function enqueue(place: 'next' | 'last') {
    const tracks = picked.filter((row) => row.track.available)
    attempt(async () => {
      await api.enqueue(ids(tracks), place)
      toast(`${tracks.length}곡을 ${place === 'next' ? '다음에 재생합니다' : '대기열 끝에 넣었습니다'}`)
    })
  }
  function remove() {
    if (!picked.length) return
    if (view.type === 'queue') attempt(() => api.removeKeys(picked.map((row) => Number(row.key))))
    else if (playlist && editable) removeTracks(playlist.id, keys(picked))
    setSelected(NONE)
  }
  const pick = (move: boolean) => ui.set({
    picker: { trackIds: ids(picked), from: playlist?.editable ? { playlistId: playlist.id, setIds: keys(picked) } : null, move },
  })
  function changeSort(key: SortKey) {
    const first = DESCENDING_FIRST.has(key)
    if (sort.key !== key) setSort({ key, descending: first })
    else if (sort.descending === first) setSort({ key, descending: !first })
    else setSort(hasPosition ? { key: 'position', descending: false } : { key, descending: first })
  }
  function reorder(moved: string[], before: string | null) {
    if (view.type === 'queue') attempt(() => api.moveKeys(moved.map(Number), before === null ? null : Number(before)))
    else if (playlist) edit(() => api.moveItems(playlist.id, moved, before), () => '순서를 바꿨습니다')
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const { managerVisible, shaded } = windows.get()
      if (!managerVisible || shaded) return
      if (event.defaultPrevented || document.querySelector('dialog[open], .menu')) return
      if (event.ctrlKey && event.code === 'KeyF') {
        event.preventDefault()
        document.querySelector<HTMLInputElement>('.filter input')?.focus()
      }
      if (isTyping(event.target)) return
      if (event.ctrlKey && event.code === 'KeyA') {
        event.preventDefault()
        setSelected(new Set(rows.map((row) => row.key)))
      } else if (event.ctrlKey && event.code === 'KeyZ') undo()
      else if (event.key === 'Delete') remove()
      else if (event.key === 'Escape') setSelected(NONE)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const none = !picked.length
  const addItems: MenuEntry[] = [
    { label: '다음에 재생', disabled: none, run: () => enqueue('next') },
    { label: '대기열 끝에 추가', disabled: none, run: () => enqueue('last') },
    { label: '이 곡으로 추천 재생', disabled: picked.length !== 1 || !picked[0].track.available || !online, run: () => startRadio(picked[0].track.id) },
    'separator',
    { label: '재생목록에 추가…', disabled: none || !online, run: () => pick(false) },
    { label: '새 재생목록으로…', disabled: none || !online, run: () => attempt(() => newPlaylist(ids(picked))) },
    'separator',
    { label: '태그·메모…', disabled: none, run: () => ui.set({ details: ids(picked) }) },
  ]
  const removeItems: MenuEntry[] = view.type === 'queue'
    ? [{ label: '대기열에서 빼기 (Delete)', disabled: none, run: remove },
      { label: '대기열 비우기', disabled: !queue.length, run: () => attempt(() => api.removeKeys(queue.map((item) => item.key))) }]
    : [{ label: '목록에서 삭제 (Delete)', disabled: none || !editable, danger: true, run: remove },
      { label: '다른 목록으로 이동…', disabled: none || !editable, run: () => pick(true) },
      { label: '중복 정리…', disabled: !editable, run: () => ui.set({ duplicates: playlist!.id }) }]
  const selectItems: MenuEntry[] = [
    { label: '모두 선택 (Ctrl+A)', run: () => setSelected(new Set(keys(rows))) },
    { label: '선택 해제 (Esc)', run: () => setSelected(NONE) },
    { label: '선택 반전', run: () => setSelected(new Set(keys(rows.filter((row) => !selected.has(row.key))))) },
    { label: '재생할 수 없는 곡 선택', run: () => {
      const missing = rows.filter((row) => !row.track.available)
      setSelected(new Set(keys(missing)))
      toast(missing.length ? `재생할 수 없는 곡 ${missing.length}개를 선택했습니다` : '재생할 수 없는 곡이 없습니다')
    } },
  ]
  const sortItems: MenuEntry[] = [
    ...SORT_KEYS.filter((key) => hasPosition || key !== 'position').map((key) => ({
      label: `${SORT_LABEL[key]}${sort.key === key ? (sort.descending ? ' ▾' : ' ▴') : ''}`, checked: sort.key === key,
      run: () => (key === 'position' ? setSort({ key, descending: false }) : changeSort(key)),
    })),
    playlist && 'separator',
    playlist && {
      label: playlist.reorderable ? '이 순서를 계정에 저장' : '이 순서를 계정에 저장 (직접 정렬 목록만 가능)',
      disabled: !editable || !playlist.reorderable || filtering || (sort.key === 'position' && !sort.descending) || rows.length !== playlist.items.length,
      run: () => edit(() => api.saveOrder(playlist.id, keys(rows)), () => {
        setSort({ key: 'position', descending: false })
        return '정렬한 순서를 계정에 저장했습니다'
      }),
    },
  ]
  const moreItems: MenuEntry[] = [
    { label: data.undo ? `실행 취소: ${data.undo} (Ctrl+Z)` : '실행 취소 (Ctrl+Z)', disabled: !data.undo || !online || busy, run: undo },
    'separator',
    playlist && { label: '목록 새로 고침', disabled: !online, run: () => attempt(() => working(() => api.syncPlaylist(playlist.id))) },
    playlist && { label: '이름 변경…', disabled: !editable, run: () => attempt(() => renamePlaylist(playlist.id)) },
    playlist && { label: '재생목록 삭제…', disabled: !editable, danger: true, run: () => attempt(() => deletePlaylist(playlist.id)) },
    { label: '모든 목록에서 중복 찾기…', disabled: !online, run: () => ui.set({ duplicates: 'all' }) },
    { label: '재생 기록 가져오기 (Google Takeout)…', run: importTakeout },
  ]

  return (
    <section className="tracks">
      <header className="tracks__head">
        <h2 title={title}>{title}</h2>
        {playlist && !playlist.editable && <span className="badge">읽기 전용</span>}
        {playlist?.editable && !playlist.reorderable && <span className="badge" title="유튜브 뮤직에서 이 목록의 정렬을 '직접 정렬'로 바꾸면 순서를 편집할 수 있습니다">자동 정렬됨</span>}
        {toolbar}
        <div className="filter">
          <input className="field" value={filter.query} placeholder="거르기 (#태그)" aria-label="목록 거르기" onChange={(event) => setFilter({ ...filter, query: event.target.value })} />
          {filtering && <button type="button" className="icon-btn" aria-label="필터 지우기" onClick={() => setFilter(NO_FILTER)}><FiX /></button>}
        </div>
        <button type="button" className="key" aria-pressed={filterOpen} onClick={() => {
          setFilterOpen(!filterOpen)
          if (!filterOpen && !filter.conditions.length) setFilter({ ...filter, conditions: [{ field: 'plays', op: 'min', value: 1, days: 0 }] })
          if (filterOpen) setFilter({ ...filter, conditions: [] })
        }}><FiFilter /> 조건</button>
      </header>
      {filterOpen && (
        <div className="tracks__filter">
          <ConditionEditor match={filter.match} conditions={filter.conditions} onChange={(match, conditions) => setFilter({ ...filter, match, conditions })} />
          <button type="button" className="btn" disabled={!filter.conditions.some(isComplete)} title="이 조건을 보관함 전체에 적용하는 목록을 만듭니다"
            onClick={() => ui.set({ smart: { title: '', rule: { match: filter.match, conditions: filter.conditions, sort: sort.key === 'position' ? { key: 'plays', descending: true } : sort, limit: null } } })}
          >자동 목록으로 저장…</button>
        </div>
      )}
      <TrackTable
        rows={rows} sort={sort} hasPosition={hasPosition} selected={selected} activeKey={activeKey}
        empty={filtering ? '조건에 맞는 곡이 없습니다' : view.type === 'search' ? (found.loading ? '검색 중…' : found.searched ? '검색 결과가 없습니다' : '유튜브 뮤직에서 노래를 찾아보세요') : view.type === 'history' && view.suggested ? '아직 추천으로 들은 곡이 없습니다' : EMPTY[view.type]}
        onReorder={reorderable ? reorder : null}
        dragData={(list) => {
          const dragged = rows.filter((row) => list.includes(row.key))
          return {
            trackIds: ids(dragged), from: playlist?.editable ? { playlistId: playlist.id, setIds: keys(dragged) } : null,
            queueKeys: view.type === 'queue' ? dragged.map((row) => Number(row.key)) : null,
          }
        }}
        onSort={changeSort} onSelect={setSelected} onOpen={open} onContextMenu={(x, y) => setMenu({ x, y })}
      />
      <footer className="tracks__foot">
        <MenuButton up className="key" label="추가" items={addItems}>ADD</MenuButton>
        <MenuButton up className="key" label="제거" items={removeItems}>REM</MenuButton>
        <MenuButton up className="key" label="선택" items={selectItems}>SEL</MenuButton>
        <MenuButton up className="key" label="정렬" items={sortItems}>SORT</MenuButton>
        <MenuButton up className="key" label="기타" items={moreItems}>MISC</MenuButton>
        <span className="screen tracks__total" role="status">
          {busy ? '유튜브에 반영하는 중…' : `${picked.length > 1 ? `${picked.length}곡 선택` : `${rows.length}곡`} · ${formatSpan(total.reduce((sum, row) => sum + (row.track.durationMs ?? 0), 0))}`}
        </span>
      </footer>
      {menu && (
        <Menu {...menu} onClose={closeMenu} items={[
          { label: '재생', disabled: none, run: () => open(picked[0]) }, ...addItems, 'separator', ...removeItems.filter((item) => item && item !== 'separator' && !item.disabled),
        ]} />
      )}
    </section>
  )
}
