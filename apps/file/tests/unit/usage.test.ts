import { beforeEach, describe, expect, it, vi } from 'vitest'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('@tauri-apps/api/core', () => ({ invoke, Channel: class {} }))
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(() => Promise.resolve(() => undefined)) }))

const { ageOf, arrangeTiles, percent } = await import('../../src/usage/tiles')
const { deleteFiles, protection, renamePath } = await import('../../src/state/files')
const { sizeOf, learn, measure, stopMeasuring, usage } = await import('../../src/state/usage')
const { feedback } = await import('../../src/state/feedback')
const { activeTab, patchTab, workspace } = await import('../../src/state/workspace')

const settle = () => new Promise((resolve) => setTimeout(resolve, 5))

describe('히트맵 배치', () => {
  const area = { x: 10, y: 20, w: 400, h: 300 }
  it('넓이가 크기에 비례하고 서로 겹치거나 밖으로 나가지 않는다', () => {
    const sizes = [6000, 4000, 900, 900, 333, 120, 50, 7, 1]
    const total = sizes.reduce((sum, size) => sum + size, 0)
    const boxes = arrangeTiles(sizes, area)
    boxes.forEach((box, index) => {
      expect(box.w * box.h).toBeCloseTo((sizes[index]! / total) * area.w * area.h, 4)
      expect(box.x).toBeGreaterThanOrEqual(area.x - 1e-6)
      expect(box.y).toBeGreaterThanOrEqual(area.y - 1e-6)
      expect(box.x + box.w).toBeLessThanOrEqual(area.x + area.w + 1e-6)
      expect(box.y + box.h).toBeLessThanOrEqual(area.y + area.h + 1e-6)
      for (const other of boxes.slice(index + 1)) {
        const across = Math.min(box.x + box.w, other.x + other.w) - Math.max(box.x, other.x)
        const down = Math.min(box.y + box.h, other.y + other.h) - Math.max(box.y, other.y)
        expect(Math.min(across, down)).toBeLessThan(1e-6)
      }
    })
  })
  it('같은 크기는 정사각형에 가깝게 놓는다', () => {
    for (const { w, h } of arrangeTiles(Array(12).fill(1) as number[], area)) expect(Math.max(w / h, h / w)).toBeLessThan(1.6)
  })
  it('0바이트와 빈 자리에서도 수가 깨지지 않는다', () => {
    expect(arrangeTiles([], area)).toEqual([])
    expect(arrangeTiles([0, 0], area).every(({ w, h }) => w === 0 && h === 0)).toBe(true)
    const [full, none] = arrangeTiles([5, 0], area)
    expect(full).toEqual(area)
    expect(none!.w * none!.h).toBe(0)
    expect(arrangeTiles([3, 2], { ...area, w: 0 }).every(({ w }) => w === 0)).toBe(true)
  })
  it('오래된 정도와 비중', () => {
    const now = Date.UTC(2026, 11, 24)
    const day = 86_400_000
    expect([0, 7, 8, 30, 200, 366, 1096].map((days) => ageOf(now - days * day, now).label)).toEqual(['1주 안', '1주 안', '1달 안', '1달 안', '1년 안', '3년 안', '3년 넘음'])
    expect(ageOf(now + day, now).label).toBe('1주 안')
    expect([percent(1, 3), percent(1, 100_000), percent(0, 5), percent(0, 0)]).toEqual(['33.3%', '0.1% 미만', '0.0%', '0.0%'])
  })
})

describe('폴더 관리', () => {
  beforeEach(() => {
    invoke.mockReset()
    invoke.mockImplementation((command: string) => Promise.resolve(command === 'list_dir' ? [] : null))
    feedback.set({ toasts: [] })
    workspace.set({
      places: [
        { kind: 'drive', name: 'C:', path: 'C:\\' }, { kind: 'folder', name: '문서', path: 'C:\\Users\\나\\Documents' },
      ] as never,
    })
  })
  const tasks = () => invoke.mock.calls.filter(([command]) => command === 'run_task')

  it('드라이브와 기본 폴더, 그것을 품은 폴더는 지키고 그 안의 폴더는 막지 않는다', () => {
    expect(protection('C:\\')).toContain('드라이브')
    expect(protection('c:\\users\\나\\documents')).toContain('문서')
    expect(protection('C:\\Users\\나')).toContain('들어 있어')
    expect(protection('C:\\Users')).toContain('들어 있어')
    expect(protection('C:\\Users\\나\\Documents\\일')).toBeNull()
    expect(protection('C:\\Users\\나\\Doc')).toBeNull()
  })
  it('지킬 폴더는 지우거나 이름을 바꾸는 작업을 시작하지 않고 까닭을 알린다', async () => {
    await deleteFiles(false, ['D:\\일', 'C:\\Users\\나'], true)
    await deleteFiles(true, ['C:\\Users\\나\\Documents'])
    await renamePath('C:\\Users', '다른 이름')
    expect(tasks()).toEqual([])
    expect(feedback.get().toasts.length).toBeGreaterThan(0)
  })
  it('지운 폴더 안을 보던 탭은 그 위로 옮긴다', async () => {
    invoke.mockImplementation((command: string) => Promise.resolve(command === 'list_dir' ? [] : command === 'run_task' ? { created: [], removed: ['D:\\일\\낡은 것'], moved: [], aborted: false } : null))
    patchTab(activeTab().id, { path: 'D:\\일\\낡은 것\\안쪽' })
    const done = deleteFiles(false, ['D:\\일\\낡은 것'], true)
    await settle()
    const { question } = feedback.get()
    expect(question).toBeTruthy()
    expect(tasks()).toEqual([])
    question!.resolve('delete')
    await done
    await settle()
    expect(activeTab().path).toBe('D:\\일')
  })
})

describe('용량 상태', () => {
  beforeEach(() => {
    invoke.mockReset()
    usage.set({ sizes: new Map(), job: null, wanted: null, version: 0 })
  })
  it('아는 하위 폴더의 크기를 대소문자와 관계없이 찾는다', async () => {
    invoke.mockResolvedValue({ total: null, children: [['일', 7]] })
    await learn('D:\\')
    expect(sizeOf('d:\\일')).toBe(7)
    expect(sizeOf('D:\\')).toBeUndefined()
  })
  it('새 계산이 앞의 계산을 밀어내도 진행 표시가 남고, 그만두면 사라진다', async () => {
    let first!: (value: null) => void
    invoke.mockImplementationOnce(() => new Promise((resolve) => (first = resolve))).mockImplementation(() => new Promise(() => undefined))
    const before = measure('D:\\가', false)
    void measure('D:\\나', true)
    first(null)
    await before
    expect(usage.get().job?.path).toBe('D:\\나')
    stopMeasuring()
    expect(usage.get().job).toBeNull()
  })
})
