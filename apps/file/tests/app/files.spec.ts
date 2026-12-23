import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { Harness } from './harness'

const app = new Harness()
test.beforeAll(() => app.start())
test.afterAll(() => app.stop())
// 파일이 사라지는 순간 미리보기가 읽던 것은 404가 된다. 뷰어는 바로 치워진다.
test.afterEach(() => expect(app.problems.splice(0).filter((problem) => !/404.*nfile\.localhost/.test(problem))).toEqual([]))

const list = () => app.page.locator('.files__scroll')
const undo = async () => {
  await list().focus()
  await app.page.keyboard.press('Control+z')
}
const powershell = (script: string) => execFileSync('powershell', ['-NoProfile', '-STA', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; ${script}`], { encoding: 'utf8' }).trim()

test('여러 개를 고르면 개수와 크기를 보여 준다', async () => {
  const { page } = app
  await app.file('가 메모.txt').click()
  await page.keyboard.press('Shift+ArrowDown')
  await page.keyboard.press('Shift+ArrowDown')
  await expect(page.locator('.preview .empty')).toContainText('3개 항목 선택')
  await app.file('사진.png').click({ modifiers: ['Control'] })
  await expect(page.locator('.files__foot')).toContainText('4개 선택')
  await app.shot('many')
  await app.file('가 메모.txt').click()
  await app.file('사진.png').click({ modifiers: ['Shift'] })
  const count = await page.locator('[role=option][aria-selected=true]').count()
  expect(count).toBeGreaterThan(3)
  await page.keyboard.press('Control+a')
  await expect(page.locator('[role=option][aria-selected=true]')).toHaveCount(await page.getByRole('option').count())
})

test('새 폴더, 이름 바꾸기, 휴지통과 실행 취소', async () => {
  const { page } = app
  await app.file('가 메모.txt').click()
  await page.keyboard.press('Control+Shift+n')
  await expect(page.getByLabel('새 이름')).toBeFocused()
  await page.getByLabel('새 이름').fill('만든 폴더')
  await page.keyboard.press('Enter')
  await expect(app.file('만든 폴더')).toBeVisible()
  expect(app.exists('만든 폴더')).toBe(true)

  // 미리보기 중인 문서도 이름을 바꿀 수 있다.
  await app.open('문서.pdf')
  await expect(page.locator('.textLayer').first()).toContainText('Hello')
  await page.keyboard.press('F2')
  await expect(page.getByLabel('새 이름')).toBeFocused()
  await page.keyboard.type('바꾼 문서')
  await page.keyboard.press('Enter')
  await expect(app.file('바꾼 문서.pdf')).toHaveAttribute('aria-selected', 'true')
  expect([app.exists('문서.pdf'), app.exists('바꾼 문서.pdf')]).toEqual([false, true])
  await undo()
  await expect(app.file('문서.pdf')).toBeVisible()

  await app.file('가 메모.txt').click()
  await app.file('사진.png').click({ modifiers: ['Control'] })
  await page.keyboard.press('Delete')
  await expect(app.file('사진.png')).toHaveCount(0)
  expect([app.exists('가 메모.txt'), app.exists('사진.png')]).toEqual([false, false])
  await undo()
  // 하나씩 되돌아오므로 둘 다 기다린다.
  await expect(app.file('사진.png')).toBeVisible()
  await expect(app.file('가 메모.txt')).toBeVisible()
  expect(app.read('가 메모.txt')).toContain('첫 줄')
})

test('보고 있는 폴더의 이름을 바꾸면 탭과 고치던 문서가 따라간다', async () => {
  const { page } = app
  await app.file('하위 폴더').dblclick()
  await app.open('안쪽.txt')
  await page.locator('.cm-content').click()
  await page.keyboard.type('고침 ')
  // 터미널이 이 폴더에 들어와 있어도 막지 않아야 한다.
  await expect.poll(async () => (await page.locator('.terminal .xterm-rows').innerText()).replace(/\s/g, ''), { timeout: 20_000 }).toContain('하위폴더>')
  await list().focus()
  await page.locator('.crumb', { hasText: '시험 폴더' }).click({ button: 'middle' })
  await app.tab('시험 폴더').click()
  await app.file('하위 폴더').click()
  await page.keyboard.press('F2')
  await page.keyboard.type('옮긴 폴더')
  await page.keyboard.press('Enter')
  await expect(app.tab('옮긴 폴더')).toBeVisible()
  await app.tab('옮긴 폴더').click()
  await expect(app.file('안쪽.txt').locator('.unsaved')).toBeVisible()
  await app.open('안쪽.txt')
  await page.keyboard.press('Control+s')
  await expect.poll(() => app.read('옮긴 폴더', '안쪽.txt')).toContain('고침')
  await app.tab('시험 폴더').click()
})

test('클립보드가 탐색기와 통한다', async () => {
  const { page } = app
  // 사용자의 클립보드를 되돌릴 수 있을 때만 시험한다.
  const plain = ['Text', 'UnicodeText', 'OEMText', 'Locale', 'System.String']
  const formats = powershell('$d=[Windows.Forms.Clipboard]::GetDataObject(); if ($d) { $d.GetFormats($false) -join "`n" }').split(/\r?\n/).filter(Boolean)
  test.skip(formats.some((format) => !plain.includes(format)), '클립보드에 글자 말고 다른 것이 있다')
  const kept = powershell('[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([Windows.Forms.Clipboard]::GetText()))')
  try {
    await app.file('가 메모.txt').click()
    await page.keyboard.press('Control+c')
    await expect.poll(() => powershell('[Windows.Forms.Clipboard]::GetFileDropList() -join "|"')).toBe(join(app.files, '가 메모.txt'))
    // 같은 폴더에 붙여 넣으면 복사본이 생긴다.
    const before = await page.getByRole('option').count()
    await page.keyboard.press('Control+v')
    await expect(page.getByRole('option')).toHaveCount(before + 1)
    await undo()
    await expect(page.getByRole('option')).toHaveCount(before)
    // 다른 프로그램이 넣은 것을 붙여 넣는다.
    const outside = join(app.root, '밖의 파일.txt')
    writeFileSync(outside, '밖')
    powershell(`$l=New-Object Collections.Specialized.StringCollection; [void]$l.Add('${outside}'); [Windows.Forms.Clipboard]::SetFileDropList($l)`)
    await list().focus()
    await page.keyboard.press('Control+v')
    await expect(app.file('밖의 파일.txt')).toHaveAttribute('aria-selected', 'true')
  } finally {
    powershell(kept ? `[Windows.Forms.Clipboard]::SetText([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${kept}')))` : '[Windows.Forms.Clipboard]::Clear()')
  }
})

test('빈 곳의 메뉴로 새 텍스트 파일을 만들어 바로 적는다', async () => {
  const { page } = app
  const box = (await list().boundingBox())!
  await page.setViewportSize({ width: 1400, height: 1200 }).catch(() => undefined)
  await page.mouse.click(box.x + box.width / 2, (await list().boundingBox())!.y + (await list().boundingBox())!.height - 8, { button: 'right' })
  await app.shot('menu')
  await page.getByRole('menuitem', { name: '새 텍스트 파일' }).click()
  await page.getByLabel('새 이름').fill('적을 것.txt')
  await page.keyboard.press('Enter')
  await expect(page.locator('.preview__name')).toHaveText('적을 것.txt')
  await page.locator('.cm-content').click()
  await page.keyboard.type('바로 적음')
  await page.keyboard.press('Control+s')
  await expect.poll(() => app.read('적을 것.txt')).toBe('바로 적음')
})
