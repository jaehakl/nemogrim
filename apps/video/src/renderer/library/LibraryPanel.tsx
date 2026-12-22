import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react'
import { FiArrowDown, FiArrowUp, FiFilePlus, FiFolderPlus, FiGrid, FiList, FiPlus, FiSearch, FiTag, FiTrash2, FiX } from 'react-icons/fi'
import { formatDuration } from '@shared/format'
import type { ItemType } from '@shared/types'
import { Menu, MenuButton, type MenuEntry } from '../components/Menu'
import { TagInput } from '../components/TagInput'
import { api } from '../lib/api'
import { isTyping } from '../lib/keyboard'
import { usePreference } from '../lib/preferences'
import { useStore } from '../lib/store'
import { attempt } from '../state/feedback'
import { library, reportImport } from '../state/library'
import { addToEdit, clipsFromItems, createEditWith, openTarget, player, setPlaylist } from '../state/player'
import { deleteWithConfirm, saveTitle, TYPE_LABEL } from './actions'
import { dialogs } from './dialogs'
import { ItemList } from './ItemList'
import { buildItems, countTags, filterItems, sortItems, type ListItem, type Sort, type SortKey } from './items'

const TABS: ItemType[] = ['edit', 'video', 'favorite']
const NO_SELECTION: ReadonlySet<number> = new Set()

const SORTS: Record<ItemType, [SortKey, string][]> = {
  edit: [['updatedAt', '수정한 날'], ['createdAt', '만든 날'], ['title', '제목'], ['durationMs', '길이']],
  video: [['createdAt', '추가한 날'], ['title', '제목'], ['detail', '파일명'], ['durationMs', '길이'], ['updatedAt', '최근 재생'], ['playCount', '재생 횟수'], ['sizeBytes', '크기']],
  favorite: [['createdAt', '등록한 날'], ['title', '제목'], ['detail', '원본 제목'], ['durationMs', '길이']],
}

async function addFiles() {
  reportImport(await api.pickFiles())
}

async function addFolder() {
  reportImport(await api.pickFolder())
}

async function newEdit() {
  const id = await createEditWith([])
  openTarget({ type: 'edit', id }, { autoplay: false })
  dialogs.set({ renaming: `edit-${id}` })
}

export function LibraryPanel() {
  const [type, setType] = useState<ItemType>('edit')
  const counts = {
    edit: useStore(library, (state) => state.edits.length),
    video: useStore(library, (state) => state.videos.length),
    favorite: useStore(library, (state) => state.favorites.length),
  }
  return (
    <div className="library">
      <header className="library__header">
        <div className="tabs" role="tablist">
          {TABS.map((item) => (
            <button key={item} type="button" role="tab" aria-selected={type === item} onClick={() => setType(item)}>
              {TYPE_LABEL[item]} <span className="tabs__count">{counts[item]}</span>
            </button>
          ))}
        </div>
        <MenuButton label="추가" className="btn btn--primary btn--small" items={[
          { label: <><FiFilePlus /> 파일 추가…</>, run: () => attempt(addFiles) },
          { label: <><FiFolderPlus /> 폴더 추가…</>, run: () => attempt(addFolder) },
          'separator',
          { label: <><FiPlus /> 새 편집 영상</>, run: () => {
            setType('edit')
            attempt(newEdit)
          } },
        ]}><FiPlus /> 추가</MenuButton>
      </header>
      <LibraryTab key={type} type={type} showVideos={() => setType('video')} />
    </div>
  )
}

function LibraryTab({ type, showVideos }: { type: ItemType; showVideos: () => void }) {
  const data = useStore(library, (state) => state)
  const target = useStore(player, (state) => state.target)
  const [view, setView] = usePreference<'table' | 'grid'>(`view.${type}`, type === 'video' ? 'table' : 'grid')
  const [sort, setSort] = usePreference<Sort>(`sort.${type}`, { key: SORTS[type][0][0], descending: true })
  const [query, setQuery] = useState('')
  const [include, setInclude] = useState<string[]>([])
  const [exclude, setExclude] = useState<string[]>([])
  const [mode, setMode] = usePreference<'and' | 'or'>('tagMode', 'and')
  const [tagsOpen, setTagsOpen] = usePreference('tagsOpen', true)
  const [selected, setSelected] = useState<ReadonlySet<number>>(NO_SELECTION)
  const [anchor, setAnchor] = useState<number | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; ids: number[]; item: ListItem } | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])

  const items = useMemo(() => buildItems(data, type), [data, type])
  const tags = useMemo(() => countTags(items), [items])
  const search = useDeferredValue(query)
  // 마지막 항목에서 태그가 사라지면 필터에서도 빠져야 목록이 비어 버리지 않는다.
  const filter = useMemo(() => {
    const exists = (tag: string) => tags.some((item) => item.name === tag)
    return { query: search, include: include.filter(exists), exclude: exclude.filter(exists), mode }
  }, [search, include, exclude, mode, tags])
  const visible = useMemo(() => sortItems(filterItems(items, filter), sort), [items, filter, sort])
  const activeId = target?.type === type ? target.id : null
  const selection = useMemo(() => visible.filter((item) => selected.has(item.id)).map((item) => item.id), [visible, selected])
  const filtering = Boolean(query || filter.include.length || filter.exclude.length)

  useEffect(() => setPlaylist(visible.map((item) => ({ type: item.type, id: item.id }))), [visible])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isTyping(event.target) || document.querySelector('dialog[open]')) return
      const only = selection.length === 1 ? selection[0] : activeId
      if (event.code === 'F2' && only !== null) {
        event.preventDefault()
        dialogs.set({ renaming: `${type}-${only}` })
      } else if (event.ctrlKey && event.code === 'KeyF') {
        event.preventDefault()
        document.querySelector<HTMLInputElement>('.search input')?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selection, activeId, type])

  function click(item: ListItem, modifiers: { ctrl: boolean; shift: boolean }) {
    if (modifiers.shift && anchor !== null) {
      const from = visible.findIndex((entry) => entry.id === anchor)
      const to = visible.findIndex((entry) => entry.id === item.id)
      setSelected(new Set(visible.slice(Math.min(from, to), Math.max(from, to) + 1).map((entry) => entry.id)))
      return
    }
    setAnchor(item.id)
    if (modifiers.ctrl) {
      const next = new Set(selected)
      if (!next.delete(item.id)) next.add(item.id)
      setSelected(next)
      return
    }
    setSelected(new Set([item.id]))
    if (item.status !== 'pending') openTarget({ type, id: item.id })
  }

  function cycleTag(tag: string) {
    if (include.includes(tag)) {
      setInclude(include.filter((name) => name !== tag))
      setExclude([...exclude, tag])
    } else if (exclude.includes(tag)) {
      setExclude(exclude.filter((name) => name !== tag))
    } else {
      setInclude([...include, tag])
    }
  }

  function menuItems(item: ListItem, ids: number[]): MenuEntry[] {
    const single = ids.length === 1
    const addable = { label: single ? '편집본에 넣기' : `${ids.length}개를 편집본에 넣기`, run: () => attempt(() => addToEdit(clipsFromItems(type, ids))) }
    return [
      single && { label: '재생', run: () => openTarget({ type, id: item.id }) },
      single && { label: '제목 바꾸기 (F2)', run: () => dialogs.set({ renaming: `${type}-${item.id}` }) },
      addable,
      { label: '이 항목들로 새 편집 만들기', run: () => attempt(async () => {
        const id = await createEditWith(clipsFromItems(type, ids))
        openTarget({ type: 'edit', id }, { autoplay: false })
      }) },
      single && type === 'favorite' && { label: '구간·정보 수정…', run: () => dialogs.set({ favorite: data.favoriteById.get(item.id)! }) },
      single && type === 'edit' && 'separator',
      single && type === 'edit' && { label: '복제', run: () => attempt(() => api.duplicateEdit(item.id)) },
      single && type === 'edit' && { label: 'MP4로 내보내기…', disabled: !item.durationMs, run: () => dialogs.set({ exportEditId: item.id }) },
      single && type === 'video' && 'separator',
      single && type === 'video' && { label: '탐색기에서 열기', run: () => attempt(() => api.revealVideo(item.id)) },
      single && type === 'video' && item.status !== 'ready' && { label: '파일 위치 다시 지정…', run: () => attempt(() => api.relinkVideo(item.id)) },
      single && type === 'video' && item.status === 'failed' && { label: '다시 분석', run: () => attempt(() => api.retryVideo(item.id)) },
      'separator',
      { label: '목록에서 지우기', danger: true, run: () => deleteWithConfirm(type, ids) },
    ]
  }

  const selectedItems = visible.filter((item) => selected.has(item.id))
  const commonTags = [...new Set(selectedItems.flatMap((item) => item.tags))]

  return (
    <>
      <div className="library__tools">
        <label className="search">
          <FiSearch aria-hidden="true" />
          <input value={query} placeholder="제목·파일명·메모·#태그 검색" aria-label="검색" onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setQuery('')
            }} />
          {query && <button type="button" aria-label="검색어 지우기" onClick={() => setQuery('')}><FiX /></button>}
        </label>
        <select className="field field--select" aria-label="정렬 기준" value={sort.key} onChange={(event) => setSort({ ...sort, key: event.target.value as SortKey })}>
          {SORTS[type].map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <button type="button" className="icon-btn" title={sort.descending ? '내림차순' : '오름차순'} aria-label={sort.descending ? '내림차순' : '오름차순'}
          onClick={() => setSort({ ...sort, descending: !sort.descending })}>{sort.descending ? <FiArrowDown /> : <FiArrowUp />}</button>
        <button type="button" className="icon-btn" title="태그 필터" aria-label="태그 필터" aria-pressed={tagsOpen} onClick={() => setTagsOpen(!tagsOpen)}><FiTag /></button>
        <div className="segmented" role="group" aria-label="보기 방식">
          <button type="button" aria-pressed={view === 'table'} title="표" aria-label="표로 보기" onClick={() => setView('table')}><FiList /></button>
          <button type="button" aria-pressed={view === 'grid'} title="타일" aria-label="타일로 보기" onClick={() => setView('grid')}><FiGrid /></button>
        </div>
      </div>

      {tagsOpen && tags.length > 0 && (
        <div className="tag-filter">
          <button type="button" className="tag-filter__mode" title="선택한 태그를 모두 포함(AND) / 하나라도 포함(OR)" onClick={() => setMode(mode === 'and' ? 'or' : 'and')}>{mode === 'and' ? '모두' : '하나라도'}</button>
          {tags.map(({ name, count }) => {
            const state = include.includes(name) ? 'include' : exclude.includes(name) ? 'exclude' : 'none'
            return (
              <button key={name} type="button" className={`tag tag--${state}`} title="누를 때마다 포함 → 제외 → 해제"
                aria-label={`${name} ${{ include: '포함', exclude: '제외', none: '선택 안 함' }[state]}`} onClick={() => cycleTag(name)}>
                {state === 'exclude' && '−'}{name} <small>{count}</small>
              </button>
            )
          })}
          {(include.length > 0 || exclude.length > 0) && <button type="button" className="link" onClick={() => {
            setInclude([])
            setExclude([])
          }}>해제</button>}
        </div>
      )}

      {selection.length > 1 && (
        <div className="bulk">
          <div className="bulk__row">
            <strong>{selection.length}개 선택 · {formatDuration(selectedItems.reduce((sum, item) => sum + (item.durationMs ?? 0), 0))}</strong>
            <button type="button" className="btn btn--small" onClick={() => attempt(() => addToEdit(clipsFromItems(type, selection)))}><FiPlus /> 편집본에 넣기</button>
            <button type="button" className="icon-btn" title="목록에서 지우기" aria-label="목록에서 지우기" onClick={() => deleteWithConfirm(type, selection)}><FiTrash2 /></button>
            <button type="button" className="icon-btn" title="선택 해제" aria-label="선택 해제" onClick={() => setSelected(NO_SELECTION)}><FiX /></button>
          </div>
          <TagInput tags={commonTags} placeholder="선택한 항목 모두에 태그 추가" onAdd={(add) => attempt(() => api.changeTags(type, selection, { add }))}
            onRemove={(tag) => attempt(() => api.changeTags(type, selection, { remove: [tag] }))} />
        </div>
      )}

      {visible.length ? (
        <ItemList items={visible} view={view} type={type} sort={sort} activeId={activeId} selected={selected}
          onSort={(key) => setSort({ key, descending: sort.key === key ? !sort.descending : key !== 'title' && key !== 'detail' })}
          onClick={click}
          onContextMenu={(item, x, y) => {
            const ids = selected.has(item.id) ? selection : [item.id]
            if (!selected.has(item.id)) setSelected(new Set(ids))
            setMenu({ x, y, ids, item })
          }}
          onRename={(id, title) => saveTitle(type, id, title)} />
      ) : (
        <EmptyList type={type} filtering={filtering} hasVideos={data.videos.length > 0} showVideos={showVideos} />
      )}
      <footer className="library__footer">{filtering ? `${visible.length} / ${items.length}개` : `${items.length}개`}</footer>
      {menu && <Menu x={menu.x} y={menu.y} items={menuItems(menu.item, menu.ids)} onClose={closeMenu} />}
    </>
  )
}

function EmptyList({ type, filtering, hasVideos, showVideos }: { type: ItemType; filtering: boolean; hasVideos: boolean; showVideos: () => void }) {
  if (filtering) return <div className="empty"><strong>조건에 맞는 항목이 없습니다</strong></div>
  if (!hasVideos) {
    return (
      <div className="empty">
        <strong>영상 파일이나 폴더를 창에 끌어다 놓으세요</strong>
        <p>원본은 복사하지 않고 위치만 기억합니다. 추가한 영상은 ‘원본 영상’ 목록에 나타납니다.</p>
        <div className="button-row">
          <button type="button" className="btn btn--primary" onClick={() => attempt(addFiles)}><FiFilePlus /> 파일 추가</button>
          <button type="button" className="btn" onClick={() => attempt(addFolder)}><FiFolderPlus /> 폴더 추가</button>
        </div>
      </div>
    )
  }
  if (type === 'favorite') {
    return <div className="empty"><strong>아직 즐겨찾기가 없습니다</strong><p>영상을 보다가 <kbd>I</kbd>와 <kbd>O</kbd>로 구간을 정하고 <kbd>B</kbd>를 누르면 등록됩니다.</p></div>
  }
  return (
    <div className="empty">
      <strong>나만의 영상을 만들어 보세요</strong>
      <ol>
        <li>원본 영상을 재생합니다.</li>
        <li>마음에 드는 부분의 시작에서 <kbd>I</kbd>, 끝에서 <kbd>O</kbd>를 누릅니다.</li>
        <li><kbd>E</kbd>를 누르면 편집 영상에 이어 붙습니다.</li>
      </ol>
      <button type="button" className="btn btn--primary" onClick={showVideos}>원본 영상 보기</button>
    </div>
  )
}
