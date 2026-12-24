// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { annotate, commonFormats, formatsAt, type Change, type Span } from '../../src/viewers/annotate'
import { formatOf, KINDS, parseDocument, parseInline, renderMarkdown, type Kind } from '../../src/viewers/markdown'

/** 화면에 보이는 글자. 브라우저와 같은 방법으로 센다. */
function shown(source: string): string[] {
  const root = new DOMParser().parseFromString(renderMarkdown(source), 'text/html')
  return [...root.querySelectorAll('[data-at]')].map((element) => element.textContent!)
}

function pick(source: string, needle: string, nth = 0): Span {
  for (const [at, text] of shown(source).entries()) {
    for (let from = text.indexOf(needle); from >= 0; from = text.indexOf(needle, from + 1)) {
      if (nth-- === 0) return { at, from, to: from + needle.length }
    }
  }
  throw new Error(`${needle}이(가) 없다`)
}

const change = (source: string, needle: string, to: Change, nth = 0) => annotate(source, [pick(source, needle, nth)], to)?.text
const mark = (source: string, needle: string, nth = 0) => change(source, needle, { mark: '' }, nth)

describe('서식 넣기', () => {
  it.each([
    ['가 나 다', '나', '가 <mark>나</mark> 다'],
    ['가 나 다', ' 나 ', '가 <mark>나</mark> 다'],
    ['## 큰 제목 ##', '제목', '## 큰 <mark>제목</mark> ##'],
    ['제목\n===', '제목', '<mark>제목</mark>\n==='],
    ['- 하나\n  - 둘 셋', '셋', '- 하나\n  - 둘 <mark>셋</mark>'],
    ['> - 하나\n>   둘째 줄', '나\n둘', '> - 하<mark>나\n>   둘</mark>째 줄'],
    ['1. [ ] 할 일', '할', '1. [ ] <mark>할</mark> 일'],
    ['\t가\n\n-\t나\n\t다', '다', '\t가\n\n-\t나\n\t<mark>다</mark>'],
    ['가 &amp; 나', '& 나', '가 <mark>&amp; 나</mark>'],
    ['가 \\* 나', '*', '가 <mark>\\*</mark> 나'],
    ['[가 나](https://x.y "나")', '나', '[가 <mark>나</mark>](https://x.y "나")'],
    ['앞 [가 나](x) 뒤', '앞 가 나', '<mark>앞 [가 나](x)</mark> 뒤'],
    ['앞 [가 나](x) 뒤', '앞 가', '<mark>앞 </mark>[<mark>가</mark> 나](x) 뒤'],
    ['앞 `코드 조각` 뒤', '조각', '앞 <mark>`코드 조각`</mark> 뒤'],
    ['앞 https://a.b/c 뒤', 'a.b', '앞 <mark>https://a.b/c</mark> 뒤'],
    ['[가][r] 나\n\n[r]: https://x.y', '가', '<mark>[가][r]</mark> 나\n\n[r]: https://x.y'],
    ['가 **나 다** 라', '가 나 다', '<mark>가 **나 다**</mark> 라'],
    ['가 **나 다** 라', '가 나', '<mark>가 **나**</mark> **다** 라'],
    ['가 ![그림](a.png) 나', '가  나', '<mark>가 ![그림](a.png) 나</mark>'],
    ['가  \n나', '가\n나', '<mark>가  \n나</mark>'],
    ['😀 가', '😀', '<mark>😀</mark> 가'],
  ])('%j에서 %j', (source, needle, expected) => {
    expect(mark(source, needle)).toBe(expected)
  })

  it('표의 칸을 정확히 찾는다', () => {
    const table = '> | 가 | 가 |\n> |---|---|\n> | 1 | 1 |\n> | a\\|b | |\n'
    expect(mark(table, '1', 1)).toBe(table.replace('| 1 |\n', '| <mark>1</mark> |\n'))
    expect(mark(table, '가', 0)).toBe(table.replace('가', '<mark>가</mark>'))
    expect(mark(table, 'b')).toBe(table.replace('b', '<mark>b</mark>'))
    expect(mark('a | b\n--|--\n가 | 나', '가')).toBe('a | b\n--|--\n<mark>가</mark> | 나')
  })

  it('굵은 글씨 뒤에 조사가 붙어 있어도 굵기가 깨지지 않는다', () => {
    expect(mark('**가 나**는', '나')).toBe('**가** <mark>**나**</mark>는')
    expect(mark('**가나다**는', '나')).toBe('**가<mark>나</mark>다**는')
    expect(mark('**가나다**는', '다')).toBe('**가나**<mark>**다**</mark>는')
    expect(mark('**가 <mark>나</mark>** 다', '나')).toBe('**가 <mark>나</mark>** 다')
    expect(change('**가**<mark>**나**</mark>**다**는', '나', { mark: null })).toBe('**가나다**는')
    expect(change('**가** <mark>**나**</mark>는', '나', { mark: null })).toBe('**가 나**는')
  })

  it('마크다운 문법을 쓰고, 문법에 맞지 않는 자리에만 태그를 쓴다', () => {
    expect(change('가 나 다', '나', { strong: '' })).toBe('가 **나** 다')
    expect(change('가 나 다', '나', { em: '' })).toBe('가 *나* 다')
    expect(change('가 나 다', '나', { strike: '' })).toBe('가 ~~나~~ 다')
    expect(change('"가"는', '"가"', { strong: '' })).toBe('<strong>"가"</strong>는')
    expect(change('가 **나 다** 라', '나', { strong: null })).toBe('가 나 **다** 라')
    expect(change('가 __나__ ***다***', '다', { strong: null })).toBe('가 __나__ *다*')
  })

  it('덮어 칠하고, 일부만 지우고, 이웃한 것을 합친다', () => {
    const green = '<mark style="background:#abc">'
    expect(change('<mark>가 나 다</mark>', '나', { mark: '#abc' })).toBe(`<mark>가 </mark>${green}나</mark><mark> 다</mark>`)
    expect(change('<mark>가 나 다</mark>', '나', { mark: null })).toBe('<mark>가 </mark>나<mark> 다</mark>')
    expect(mark('<mark>가</mark>나', '나')).toBe('<mark>가나</mark>')
    expect(change('<u>가</u> <span style="color:red">나</span>', '가 나', { underline: null, color: null })).toBe('가 나')
  })

  it('메모에는 어떤 글자든 쓸 수 있다', () => {
    const note = '"따옴표" <b> & `코드` | 칸\n둘째 줄 &amp;'
    for (const source of ['앞 `코드` 가', '| 가 |\n|---|\n| 나 |']) {
      const text = change(source, '가', { note })!
      expect(formatsAt(text, pick(text, '가').at, pick(text, '가').from)).toMatchObject([{ kind: 'note', value: note }])
      expect(change(text, '가', { note: null })).toBe(source)
    }
  })

  it('여러 곳을 한 번에 바꾼다', () => {
    const source = '# 가\n\n- 나\n- 다\n\n| 라 | 마 |\n|---|---|\n'
    const spans = shown(source).map((text, at) => ({ at, from: 0, to: text.length }))
    expect(annotate(source, spans, { underline: '' })).toEqual({ missed: false, text: '# <u>가</u>\n\n- <u>나</u>\n- <u>다</u>\n\n| <u>라</u> | <u>마</u> |\n|---|---|\n' })
  })

  it('걸려 있는 서식을 알려준다', () => {
    const source = '**가 <u>나 다</u>**'
    expect(commonFormats(source, [pick(source, '가 나')])).toMatchObject({ strong: '', underline: null, mark: null })
    expect(commonFormats(source, [pick(source, '나 다')])).toMatchObject({ strong: '', underline: '' })
    expect(formatsAt(source, 0, 2)).toEqual([{ kind: 'underline', value: '', span: { at: 0, from: 1, to: 5 } }, { kind: 'strong', value: '', span: { at: 0, from: 0, to: 5 } }])
  })
})

/** 되풀이할 수 있는 난수 */
function random(seed: number) {
  return (limit: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return Math.floor((seed / 2147483648) * limit)
  }
}

function letters(source: string) {
  const { inlines, env } = parseDocument(source)
  return inlines.map(({ content }) => {
    const open: ReturnType<typeof formatOf>[] = []
    const all: { letter: string; formats: string }[] = []
    for (const token of parseInline(content, env).tokens) {
      if (token.nesting > 0) open.push(formatOf(token))
      else if (token.nesting < 0) open.pop()
      else {
        const text = token.type.endsWith('break') ? '\n' : token.type === 'image' ? '' : token.content
        const formats: Partial<Record<Kind, string>> = {}
        for (const format of open) if (format) formats[format.kind] = format.value
        for (const letter of text.split('')) all.push({ letter, formats: KINDS.map((kind) => formats[kind] ?? '-').join() })
      }
    }
    return all
  })
}

it('어디를 골라 무엇을 해도 본문과 다른 글자의 서식이 그대로다', () => {
  const next = random(7)
  const documents = [
    '# 제목 *기울임*은\n\n본문 **굵게 쓴 글**은 [링크 **글**](https://x.y)와 `코드 a*b`이다. "인용"과 (괄호)도\n둘째 줄 &lt;태그&gt; https://a.b/c?d=e 끝.',
    '> 인용 ~~지운 글~~을\n> 이어서 __밑줄__ ***둘 다***의 예\n\n1. 하나 **둘**\n   - 셋 넷 \\* 다섯\n\n| 이름 | a\\|b **값** |\n|---|:-:|\n| 가 나 | 가 나 |\n| `x` | |',
    '<mark>이미 **칠한** 글</mark>과 <span title="메모">메모 <u>단 글</u></span>, <b>굵은</b> 글.\n\n**가나**다 *라마*바 **사 *아 자* 차**카',
  ]
  const changes: Change[] = [
    { mark: '' }, { mark: '#a5d6a7' }, { color: '#e5484d' }, { underline: '' }, { strong: '' }, { em: '' }, { strike: '' }, { note: 'a "b" | c' },
    { mark: null }, { strong: null }, Object.fromEntries(KINDS.map((kind) => [kind, null])),
  ]
  let [failed, total] = [0, 0]
  for (const start of documents) {
    for (let round = 0; round < 12; round += 1) {
      let source = start
      for (let step = 0; step < 8; step += 1) {
        const before = letters(source)
        const at = next(before.length)
        const size = before[at]!.length
        const from = next(size)
        const to = from + 1 + next(size - from)
        const wanted = changes[next(changes.length)]!
        total += 1
        const result = annotate(source, [{ at, from, to }], wanted)
        if (!result) {
          failed += 1
          continue
        }
        const after = letters(result.text)
        const where = JSON.stringify({ source, at, from, to, wanted, text: result.text })
        expect(after.map((line) => line.map(({ letter }) => letter).join('')), where).toEqual(before.map((line) => line.map(({ letter }) => letter).join('')))
        before.forEach((line, index) => line.forEach(({ letter, formats }, place) => {
          if (/\s/.test(letter)) return
          const inside = index === at && place >= from && place < to
          // 코드와 주소는 전체로 넓어지므로 바깥쪽이 함께 바뀔 수 있다.
          const now = after[index]![place]!.formats
          if (inside) KINDS.forEach((kind, order) => wanted[kind] !== undefined && expect(now.split(',')[order], where).toBe((wanted[kind] ?? '-').split(',')[0]))
          else if (!/`|https/.test(source)) expect(now, where).toBe(formats)
        }))
        source = result.text
      }
    }
  }
  expect(failed / total).toBeLessThan(0.02)
})

it('긴 문단도 금방 고친다', () => {
  const source = '가나다 **라마** `바` 사아자 '.repeat(200).trim()
  const started = performance.now()
  expect(annotate(source, [{ at: 0, from: 1200, to: 1500 }], { mark: '' })).not.toBeNull()
  expect(performance.now() - started).toBeLessThan(2000)
})
