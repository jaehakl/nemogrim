import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Entry } from '../../src/lib/api'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('@tauri-apps/api/core', () => ({ invoke, Channel: class {} }))
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(() => Promise.resolve(() => undefined)) }))

const { preferences, writePreference } = await import('../../src/lib/preferences')
const defaults = preferences.get()
const { arrange } = await import('../../src/explorer/sort')
const { typeahead } = await import('../../src/explorer/shortcuts')
const { crumbs, parentOf, contains, rebase } = await import('../../src/lib/paths')
const { goBack, goForward, goUp, navigate, openEntry, select, refresh, selectAll, selectedEntries, selectTo, setFilter, toggleSelect } = await import('../../src/state/explorer')
const { activateTab, closeTab, cycleTab, moveTab, openTab, reopenTab, restoreTabs } = await import('../../src/state/tabs')
const { activeTab, patchTab, workspace } = await import('../../src/state/workspace')
const { favorites, addFavorites, labelOf, renameFavorite } = await import('../../src/state/favorites')
const { finishRename, files, follow } = await import('../../src/state/files')

const entry = (name: string, more: Partial<Entry> = {}): Entry =>
  ({ name, path: `C:\\일\\${name}`, isDir: false, size: 1, modified: 1, hidden: false, ...more })
const names = (entries: Entry[]) => entries.map(({ name }) => name)
const settle = () => new Promise((resolve) => setTimeout(resolve, 5))

describe('목록 정렬', () => {
  const entries = [entry('파일10.txt', { size: 5 }), entry('파일2.txt', { size: 9 }), entry('나.hwp', { hidden: true }), entry('하위', { isDir: true })]
  const base = { sort: { key: 'name', descending: false } as const, filter: '', showHidden: false }

  it('폴더를 앞에 두고 숫자를 크기순으로 세운다', () => {
    expect(names(arrange(entries, base))).toEqual(['하위', '파일2.txt', '파일10.txt'])
    expect(names(arrange(entries, { ...base, sort: { key: 'size', descending: true } }))).toEqual(['하위', '파일2.txt', '파일10.txt'])
    expect(names(arrange(entries, { ...base, sort: { key: 'name', descending: true } }))).toEqual(['하위', '파일10.txt', '파일2.txt'])
  })
  it('크기를 아는 폴더는 크기순에 넣는다', () => {
    const folders = [entry('가', { isDir: true }), entry('나', { isDir: true }), entry('다', { isDir: true })]
    const sizes = new Map([['c:\\일\\나', 5], ['c:\\일\\다', 9]])
    expect(names(arrange(folders, { ...base, sort: { key: 'size', descending: true }, sizes }))).toEqual(['다', '나', '가'])
  })
  it('이름으로 거르고 숨긴 항목은 요청할 때만 보인다', () => {
    expect(names(arrange(entries, { ...base, filter: 'TXT 10' }))).toEqual(['파일10.txt'])
    expect(names(arrange(entries, { ...base, showHidden: true }))).toContain('나.hwp')
  })
})

describe('경로', () => {
  it('상위 폴더와 경로 조각을 구한다', () => {
    expect(parentOf('C:\\a\\b')).toBe('C:\\a')
    expect(parentOf('C:\\a')).toBe('C:\\')
    expect(parentOf('C:\\')).toBe('')
    expect(parentOf('\\\\서버\\공유\\a')).toBe('\\\\서버\\공유')
    expect(parentOf('\\\\서버\\공유')).toBe('')
    expect(crumbs('C:\\a\\b').map((crumb) => crumb.path)).toEqual(['C:\\', 'C:\\a', 'C:\\a\\b'])
    expect(contains('C:\\a', 'c:\\A\\b')).toBe(true)
    expect(contains('C:\\a', 'C:\\ab')).toBe(false)
    expect(rebase('C:\\a\\b\\c', 'c:\\A\\b', 'D:\\새')).toBe('D:\\새\\c')
    expect(rebase('C:\\ab', 'C:\\a', 'D:\\새')).toBeNull()
    expect(rebase('', 'C:\\a', 'D:\\새')).toBeNull()
  })
})

it('친 글자로 시작하는 항목을 차례로 찾는다', () => {
  const list = [{ name: '가' }, { name: '나1' }, { name: '나2' }, { name: '다' }]
  expect(typeahead(list, '나', 0)).toBe(1)
  expect(typeahead(list, '나나', 1)).toBe(2)
  expect(typeahead(list, '나2', 1)).toBe(2)
  expect(typeahead(list, '없', 0)).toBe(-1)
})

describe('폴더 이동', () => {
  let pending: Map<string, (entries: Entry[]) => void>
  beforeEach(async () => {
    pending = new Map()
    invoke.mockReset()
    invoke.mockImplementation((command: string, args: { path: string }) => {
      if (command === 'list_dir') return new Promise((resolve) => pending.set(args.path, resolve))
      return Promise.resolve(command === 'places' ? [] : undefined)
    })
    navigate('')
    await settle()
    patchTab(activeTab().id, { back: [], forward: [] })
  })

  it('늦게 온 앞 폴더의 목록은 버린다', async () => {
    navigate('C:\\느림')
    navigate('C:\\빠름')
    pending.get('C:\\빠름')!([entry('새것')])
    await settle()
    pending.get('C:\\느림')!([entry('옛것')])
    await settle()
    expect(activeTab().path).toBe('C:\\빠름')
    expect(names(activeTab().entries)).toEqual(['새것'])
  })

  it('뒤로, 앞으로, 위로 옮기고 선택을 되살린다', async () => {
    const child = entry('b', { path: 'C:\\a\\b', isDir: true })
    navigate('C:\\a')
    pending.get('C:\\a')!([child])
    await settle()
    select(child.path)
    await openEntry(child)
    pending.get('C:\\a\\b')!([])
    await settle()
    goBack()
    pending.get('C:\\a')!([child])
    await settle()
    expect(activeTab()).toMatchObject({ path: 'C:\\a', cursor: child.path })
    goForward()
    pending.get('C:\\a\\b')!([])
    await settle()
    goUp()
    pending.get('C:\\a')!([child])
    await settle()
    expect(activeTab()).toMatchObject({ path: 'C:\\a', cursor: child.path })
  })

  it('파일은 실행하고, 폴더 바로가기는 앱 안에서 연다', async () => {
    invoke.mockImplementation((command: string, args: { path: string }) =>
      Promise.resolve(command === 'open_entry' ? (args.path.endsWith('.lnk') ? { action: 'navigate', path: 'D:\\대상' } : { action: 'launched' }) : []))
    await openEntry(entry('보고서.xyz'))
    expect(invoke).toHaveBeenCalledWith('open_entry', { path: 'C:\\일\\보고서.xyz' })
    expect(activeTab().path).toBe('')
    await openEntry(entry('바로 가기.lnk'))
    expect(activeTab().path).toBe('D:\\대상')
  })
})

describe('탭', () => {
  let pending: Map<string, (entries: Entry[]) => void>
  beforeEach(async () => {
    pending = new Map()
    preferences.set(defaults)
    invoke.mockReset()
    invoke.mockImplementation((command: string, args: { path: string }) =>
      command === 'list_dir' ? new Promise((resolve) => pending.set(args.path, resolve)) : Promise.resolve(command === 'places' ? [] : undefined))
    await restoreTabs(null)
  })
  const paths = () => workspace.get().tabs.map((tab) => tab.path)
  const answer = async (path: string, entries: Entry[] = []) => {
    pending.get(path)!(entries)
    await settle()
  }

  it('늦게 온 목록이 다른 탭에 들어가지 않는다', async () => {
    openTab('C:\\가')
    const first = workspace.get().active
    openTab('C:\\나')
    await answer('C:\\나', [entry('나의 것')])
    await answer('C:\\가', [entry('가의 것')])
    expect(names(activeTab().entries)).toEqual(['나의 것'])
    expect(names(workspace.get().tabs.find((tab) => tab.id === first)!.entries)).toEqual(['가의 것'])
  })

  it('닫고, 다시 열고, 옮기고, 차례로 넘긴다', async () => {
    openTab('C:\\가')
    openTab('C:\\나')
    expect(paths()).toEqual(['', 'C:\\가', 'C:\\나'])
    await closeTab(workspace.get().active)
    expect(activeTab().path).toBe('C:\\가')
    reopenTab()
    expect(activeTab().path).toBe('C:\\나')
    cycleTab(1)
    expect(activeTab().path).toBe('')
    cycleTab(-1)
    expect(activeTab().path).toBe('C:\\나')
    moveTab(2, 0)
    expect(paths()).toEqual(['C:\\나', '', 'C:\\가'])
    for (const tab of workspace.get().tabs) await closeTab(tab.id)
    expect(paths()).toEqual([''])
  })

  it('다음에 켤 때 되살리고, 보지 않은 탭은 읽지 않는다', async () => {
    openTab('C:\\가')
    openTab('C:\\나')
    activateTab(workspace.get().tabs[1]!.id)
    pending.clear()
    const restored = restoreTabs(null)
    expect([paths(), activeTab().path]).toEqual([['', 'C:\\가', 'C:\\나'], 'C:\\가'])
    await answer('C:\\가')
    await restored
    expect([...pending.keys()]).toEqual(['C:\\가'])
    void restoreTabs({ folder: 'D:\\받은 폴더', select: null })
    expect([paths().length, activeTab().path]).toEqual([4, 'D:\\받은 폴더'])
  })

  it('시작할 폴더를 정했으면 거기서 시작하고, 없어졌으면 내 PC에서 시작한다', async () => {
    const tabs = { paths: [{ path: 'C:\\가', sort: defaults.sort }], active: 0 }
    writePreference('tabs', tabs)
    writePreference('startFolder', 'C:\\정한 곳')
    writePreference('start', 'home')
    await restoreTabs(null)
    expect(paths()).toEqual([''])
    writePreference('start', 'folder')
    void restoreTabs(null)
    expect(paths()).toEqual(['C:\\정한 곳'])
    // 명령줄로 받은 폴더가 먼저다.
    void restoreTabs({ folder: 'D:\\받은 폴더', select: null })
    expect(paths()).toEqual(['D:\\받은 폴더'])

    invoke.mockImplementation((command: string, args: { path: string }) =>
      command === 'list_dir' && args.path === 'C:\\정한 곳' ? Promise.reject(new Error('없는 폴더')) : Promise.resolve([]))
    await restoreTabs(null)
    expect(paths()).toEqual([''])
  })

  it('옮긴 폴더를 탭과 즐겨찾기가 따라간다', async () => {
    openTab('C:\\일\\가\\안')
    addFavorites(['C:\\일\\가', 'C:\\일\\가', 'C:\\일\\가나'])
    renameFavorite('C:\\일\\가나', '별명')
    follow([['C:\\일\\가', 'D:\\새 자리']])
    expect(activeTab().path).toBe('D:\\새 자리\\안')
    expect(favorites.get().items.map((item) => [item.path, labelOf(item)])).toEqual([['D:\\새 자리', '새 자리'], ['C:\\일\\가나', '별명']])
  })

  it('여러 개를 고르고, 가려진 항목은 빼놓는다', async () => {
    navigate('C:\\일')
    const list = ['1.txt', '2.txt', '3.md', '4.txt'].map((name) => entry(name))
    await answer('C:\\일', list)
    const chosen = () => names(selectedEntries())
    select(list[1]!.path)
    selectTo(list[3]!.path)
    expect(chosen()).toEqual(['2.txt', '3.md', '4.txt'])
    selectTo(list[0]!.path)
    expect(chosen()).toEqual(['1.txt', '2.txt'])
    toggleSelect(list[3]!.path)
    toggleSelect(list[0]!.path)
    expect(chosen()).toEqual(['2.txt', '4.txt'])
    selectAll()
    setFilter('txt')
    expect(chosen()).toEqual(['1.txt', '2.txt', '4.txt'])
  })

  it('폴더를 여는 중에 새로 고쳐도 고를 항목과 폴더 감시를 잃지 않는다', async () => {
    navigate('C:\\일\\안')
    await answer('C:\\일\\안')
    goUp()
    const again = refresh()
    invoke.mockClear()
    await answer('C:\\일', [entry('안', { path: 'C:\\일\\안', isDir: true })])
    await again
    expect(names(selectedEntries())).toEqual(['안'])
    expect(invoke).toHaveBeenCalledWith('watch_dir', { path: 'C:\\일' })
  })

  it('늦게 끝난 이름 바꾸기가 그사이 고른 것을 빼앗지 않는다', async () => {
    navigate('C:\\일')
    const [a, b, renamed] = [entry('가.txt'), entry('나.txt'), entry('다.txt')]
    await answer('C:\\일', [a!, b!])
    const rename = async (meanwhile: () => void) => {
      let done!: (outcome: unknown) => void
      const list = invoke.getMockImplementation()!
      invoke.mockImplementation((command: string, args: { path: string }) => (command === 'run_task' ? new Promise((resolve) => (done = resolve)) : list(command, args)))
      select(a!.path)
      files.set({ renaming: a!.path })
      const finished = finishRename(a!.path, '다.txt')
      await settle()
      meanwhile()
      done({ created: [], moved: [[a!.path, renamed!.path]], removed: [], aborted: false })
      await settle()
      await answer('C:\\일', [b!, renamed!])
      await finished
      return names(selectedEntries())
    }
    expect(await rename(() => select(b!.path))).toEqual(['나.txt'])
    expect(await rename(() => undefined)).toEqual(['다.txt'])
  })
})
