import { describe, expect, it, vi } from 'vitest'
import type { FileInfo } from '../../src/lib/api'
import { localImage, renderMarkdown } from '../../src/viewers/markdown'
import { candidates } from '../../src/viewers/registry'
import { stepZoom } from '../../src/viewers/zoom'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

const pick = (ext: string, kind: FileInfo['kind'], handler = false) =>
  candidates({ path: `C:\\a.${ext}`, name: `a.${ext}`, ext, kind, size: 1, modified: 1, internet: false, handler, token: 't' }).map(({ id }) => id)

describe('뷰어 고르기', () => {
  it.each([
    ['hwp', 'ole', true, ['hwp']],
    ['hwpx', 'zip', true, ['hwp']],
    ['docx', 'zip', true, ['native']],
    ['xls', 'ole', true, ['native']],
    ['pdf', 'pdf', true, ['pdf', 'native']],
    ['md', 'text', false, ['markdown', 'text']],
    ['py', 'text', false, ['text']],
    ['csv', 'text', false, ['text']],
    ['svg', 'text', false, ['image', 'text']],
    ['mp4', 'binary', false, ['media']],
    ['html', 'text', true, ['text', 'native']],
  ] as const)('%s', (ext, kind, handler, expected) => {
    expect(pick(ext, kind, handler)).toEqual(expected)
  })

  it('확장자보다 실제 내용을 따른다', () => {
    expect(pick('hwp', 'image', true)).toEqual(['image'])
    expect(pick('dat', 'pdf')).toEqual(['pdf'])
    expect(pick('ts', 'text')).toEqual(['text'])
  })

  it('볼 수 없는 파일에는 후보가 없다', () => {
    expect(pick('exe', 'binary')).toEqual([])
    expect(pick('docx', 'cloud', true)).toEqual([])
    expect(pick('docx', 'empty', true)).toEqual([])
  })
  it('새로 만든 빈 텍스트 파일은 바로 고칠 수 있다', () => {
    expect(pick('txt', 'empty')).toEqual(['text'])
    expect(pick('md', 'empty')).toEqual(['markdown', 'text'])
    expect(pick('', 'empty')).toEqual(['text'])
  })
})

describe('마크다운', () => {
  it('문서 속 HTML과 스크립트 주소를 실행하지 않는다', () => {
    const html = renderMarkdown('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[눌러](javascript:alert(1))')
    expect(html).not.toMatch(/<script|<img|href="javascript/i)
  })
  it('문서 옆의 그림만 읽는다', () => {
    expect(localImage('./img/a%20b.png', 'C:\\글\\노트')).toBe('C:\\글\\노트\\img\\a b.png')
    expect(localImage('../a.png', 'C:\\글\\노트')).toBe('C:\\글\\a.png')
    for (const source of ['https://x.com/a.png', 'file:///C:/a.png', '//서버/a.png', 'C:\\a.png', 'C%3A/a.png', '\\\\서버\\a.png', '../../../../../a.png', '']) {
      expect(localImage(source, 'C:\\글\\노트'), source).toBeNull()
    }
  })
})

it('배율을 단계별로 바꾼다', () => {
  expect(stepZoom(1, 1)).toBe(1.1)
  expect(stepZoom(1.04, -1)).toBe(1)
  expect(stepZoom(8, 1)).toBe(8)
})
