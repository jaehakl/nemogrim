import { describe, expect, it } from 'vitest'
import { FolderSync } from '../../src/terminal/sync'

/** 목록과 셸을 흉내 낸다. 셸은 답을 바로 하지 않고 쌓아 둔다. */
function setup(start: string) {
  const list = { path: start }
  const asked: string[] = []
  const sync: FolderSync = new FolderSync(start, {
    go: (path) => asked.push(path),
    navigate: (path) => move(path),
    changed: () => undefined,
  })
  const move = (path: string) => {
    list.path = path
    sync.follow(path)
  }
  /** 셸이 다음 부탁을 들어준다. */
  const answer = () => {
    const path = asked.shift()!
    sync.report(path)
    sync.ready()
  }
  return { list, asked, sync, move, answer }
}

describe('목록과 터미널의 폴더 맞추기', () => {
  it('목록을 따라가고 되돌아오는 신호에는 움직이지 않는다', () => {
    const { list, asked, sync, move, answer } = setup('C:\\가')
    sync.report('C:\\가')
    sync.ready()
    expect(asked).toEqual([])
    // 답이 오기 전에 빠르게 두 번 옮긴다.
    move('C:\\나')
    move('C:\\다')
    expect(asked).toEqual(['C:\\나', 'C:\\다'])
    answer()
    expect(list.path).toBe('C:\\다')
    answer()
    expect([list.path, asked]).toEqual(['C:\\다', []])
  })

  it('터미널의 cd를 목록이 따라가고 다시 보내지 않는다', () => {
    const { list, asked, sync } = setup('C:\\가')
    sync.report('C:\\가')
    sync.ready()
    sync.run()
    sync.report('C:\\나')
    sync.ready()
    expect([list.path, asked]).toEqual(['C:\\나', []])
  })

  it('명령이 끝난 다음 옮긴다', () => {
    const { list, asked, sync, move, answer } = setup('C:\\가')
    sync.report('C:\\가')
    sync.ready()
    sync.run()
    move('C:\\나')
    expect([asked, sync.pending]).toEqual([[], 'C:\\나'])
    sync.report('C:\\가')
    sync.ready()
    expect([list.path, asked, sync.pending]).toEqual(['C:\\나', ['C:\\나'], null])
    answer()
    // 기다리는 동안 제자리로 돌아왔으면 옮기지 않는다.
    sync.run()
    move('C:\\다')
    move('C:\\나')
    sync.report('C:\\나')
    sync.ready()
    expect(asked).toEqual([])
  })

  it('내 PC에서는 터미널이 머물고, 처음 위치도 목록을 옮기지 않는다', () => {
    const { list, asked, sync, move } = setup('')
    sync.report('C:\\Users\\나')
    sync.ready()
    expect(list.path).toBe('')
    move('C:\\가')
    expect(asked).toEqual(['C:\\가'])
    sync.report('C:\\가')
    move('')
    expect(asked).toHaveLength(1)
  })

  it('옮기지 못한 폴더 때문에 다음 cd를 놓치지 않는다', () => {
    const { list, sync, move } = setup('C:\\가')
    sync.report('C:\\가')
    sync.ready()
    move('C:\\사라짐')
    sync.report('C:\\가')
    sync.ready()
    expect(list.path).toBe('C:\\사라짐')
    sync.run()
    sync.report('C:\\나')
    expect(list.path).toBe('C:\\나')
  })
})
