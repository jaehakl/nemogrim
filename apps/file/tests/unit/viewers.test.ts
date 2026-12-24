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
  it('서식 태그는 정해진 형태만 알아본다', () => {
    const show = (text: string) => renderMarkdown(text).replace(/^<p><span data-at="0">|<\/span><\/p>\n$/g, '')
    expect(show('<mark>가 **나**</mark> <u>다</u> <b>라</b>')).toBe('<mark>가 <strong>나</strong></mark> <u>다</u> <b>라</b>')
    expect(show('<mark style="background: #FFF3A3A6;">가</mark>')).toBe('<mark style="background:#FFF3A3A6">가</mark>')
    expect(show('<span title="&quot;&lt;b&gt;&#10;">가</span>')).toBe('<span class="note" title="&quot;&lt;b&gt;\n">가</span>')
    for (const text of [
      '<mark onclick="x">가</mark>', '<span style="color:red;background:url(//x)">가</span>', '<span style="color:url(x)">가</span>', '<span class="a">가</span>',
      '<mark style="position:fixed">가</mark>', '<u>가', '가</u>', '<iframe>가</iframe>', '<span title="a" onclick="b">가</span>',
    ]) expect(show(text), text).not.toMatch(/<(?!\/)/)
  })
  it('닫지 않은 태그가 아주 많아도 멈추지 않는다', () => {
    const started = performance.now()
    renderMarkdown('<mark>'.repeat(5000))
    renderMarkdown('<u><mark>'.repeat(3000) + '</u>'.repeat(3000))
    expect(performance.now() - started).toBeLessThan(3000)
  })
  it('링크 위에서도 글자를 고를 수 있게 주소는 따로 적어 둔다', () => {
    expect(renderMarkdown('[가](https://x.y "나") <https://z.w>')).toContain('<a data-href="https://x.y" title="나">가</a> <a data-href="https://z.w" title="https://z.w">')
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
