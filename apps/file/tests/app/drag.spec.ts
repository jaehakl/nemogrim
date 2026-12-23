import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator } from '@playwright/test'
import { Harness } from './harness'

// 진짜 마우스를 움직이므로 FILE_MOUSE=1일 때만 한다.
test.skip(process.env.FILE_MOUSE !== '1', 'FILE_MOUSE=1일 때만 한다')
test.describe.configure({ mode: 'serial' })

const app = new Harness()
const run = (script: string, ...args: string[]) =>
  execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(import.meta.dirname, script), ...args], { encoding: 'utf8' }).trim()

let outside = ''
let place: { app: number; explorer: number; appArea: number[]; explorerArea: number[] }

test.beforeAll(async () => {
  await app.start()
  outside = join(app.root, 'outside')
  mkdirSync(outside)
  writeFileSync(join(outside, 'from-explorer.txt'), '밖')
  place = JSON.parse(run('windows.ps1', '-AppPid', String(app.pid), '-Folder', outside)) as typeof place
})
test.afterAll(async () => {
  if (outside) run('windows.ps1', '-AppPid', '0', '-Folder', outside, '-Close')
  await app.stop()
})

/** 화면에서 이 요소가 있는 자리 */
async function spot(target: Locator): Promise<[number, number]> {
  await target.scrollIntoViewIfNeeded()
  const box = (await target.boundingBox())!
  const ratio = await app.page.evaluate(() => window.devicePixelRatio)
  return [Math.round(place.appArea[0]! + (box.x + Math.min(60, box.width / 2)) * ratio), Math.round(place.appArea[1]! + (box.y + box.height / 2) * ratio)]
}
const blank = (): [number, number] => [place.explorerArea[2]! - 120, place.explorerArea[3]! - 160]

function drag(from: [number, number], to: [number, number], windows: [number, number], key = ''): void {
  // 앞의 시험이 움직인 것은 사용자가 쓴 것으로 세지 않는다.
  const idle = moved ? '0' : '20'
  const answer = run('mouse.ps1', '-Steps', `${[...from, 0].join(',')};${[...to, 700].join(',')}`, '-Windows', windows.join(','), '-Idle', idle, ...(key ? ['-Key', key] : []))
  expect(answer).toBe('done')
  moved = true
}
let moved = false

test('앱에서 탐색기로: 같은 드라이브는 이동, Ctrl은 복사', async () => {
  await app.file('사진.png').click()
  drag(await spot(app.file('사진.png')), blank(), [place.app, place.explorer], 'ctrl')
  await expect.poll(() => app.exists('..', 'outside', '사진.png')).toBe(true)
  expect(app.exists('사진.png')).toBe(true)
  drag(await spot(app.file('가 메모.txt')), blank(), [place.app, place.explorer])
  await expect.poll(() => app.exists('..', 'outside', '가 메모.txt')).toBe(true)
  await expect(app.file('가 메모.txt')).toHaveCount(0)
})

test('앱 안에서: 폴더로 옮기고 되돌린다, 즐겨찾기에 고정한다', async () => {
  const { page } = app
  drag(await spot(app.file('가짜.hwp')), await spot(app.file('하위 폴더')), [place.app, place.app])
  await expect.poll(() => app.exists('하위 폴더', '가짜.hwp')).toBe(true)
  await expect(app.file('가짜.hwp')).toHaveCount(0)
  await page.locator('.files__scroll').focus()
  await page.keyboard.press('Control+z')
  await expect(app.file('가짜.hwp')).toBeVisible()
  drag(await spot(app.file('하위 폴더')), await spot(page.locator('.favorites')), [place.app, place.app])
  await expect(page.locator('.favorites .branch__name')).toHaveText('하위 폴더')
  expect(app.exists('하위 폴더')).toBe(true)
})

test('탐색기에서 앱으로', async () => {
  const at = run('item.ps1', '-Folder', outside, '-Name', 'from-explorer.txt').split(',').map(Number) as [number, number]
  drag(at, await spot(app.file('하위 폴더')), [place.explorer, place.app])
  await expect.poll(() => app.exists('하위 폴더', 'from-explorer.txt')).toBe(true)
  expect(app.exists('..', 'outside', 'from-explorer.txt')).toBe(false)
})
