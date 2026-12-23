import { describe, expect, it } from 'vitest'
import { restoreWindow, windowLayout } from '../../src/main/windows/layout'

describe('통합 창 크기', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 }
  const saved = restoreWindow(null, area)

  it('두 창 설정에서 플레이어 위치와 보관함 크기를 이어받는다', () => {
    const position = { x: 42, y: 63 }
    const migrated = restoreWindow({
      player: position, library: { x: 900, y: 300, width: 930, height: 510 },
      libraryVisible: false, scale: 2, shaded: false, alwaysOnTop: true,
    }, area)
    expect(migrated).toEqual({
      position, library: { width: 930, height: 510 }, managerVisible: false,
      scale: 2, shaded: false, alwaysOnTop: true, maximized: false,
    })
    expect(windowLayout(migrated, area).bounds).toEqual({ ...position, width: 840, height: 336 })
    expect(windowLayout({ ...migrated, managerVisible: true }, area).bounds).toEqual({ ...position, width: 930, height: 846 })
  })

  it('아래쪽에서 펼치거나 모니터가 바뀌면 작업 영역 안으로 옮긴다', () => {
    const outside = { ...saved, position: { x: 2500, y: 980 } }
    expect(windowLayout(outside, area).bounds).toEqual({ x: 1500, y: 232, width: 420, height: 808 })
    const small = { x: -1280, y: -20, width: 1280, height: 680 }
    expect(windowLayout({ ...outside, library: { width: 2000, height: 4000 } }, small).bounds).toEqual(small)
  })

  it('한 줄 접기와 두 배 크기를 적용해도 보관함 크기가 변하지 않는다', () => {
    expect(windowLayout({ ...saved, shaded: true }, area).bounds).toMatchObject({ width: 420, height: 32 })
    expect(windowLayout({ ...saved, scale: 2 }, area).bounds).toMatchObject({ width: 840, height: 976 })
    expect(windowLayout(saved, area).bounds).toMatchObject({ width: 420, height: 808 })
  })
})
