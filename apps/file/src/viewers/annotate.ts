import type { Env } from 'markdown-it'
import { formatOf, KINDS, markups, parseDocument, parseInline, type Format, type Inline, type Kind } from './markdown'

/** 화면에 보이는 글자의 범위. at은 글 토막의 번호, from과 to는 그 안에서의 글자 위치 */
export interface Span { at: number; from: number; to: number }
/** 바꿀 서식. null이면 지운다. */
export type Change = Partial<Record<Kind, string | null>>

interface Item extends Format { from: number; to: number }
type Formats = Record<Kind, (string | null)[]>

/** 글 토막 하나를 해석한 결과 */
interface View {
  /** 화면에 보이는 글자 */
  text: string
  /** 글자마다 걸린 서식 */
  formats: Formats
  items: Item[]
  /** 서식이 엇갈려 걸칠 수 없는 링크 */
  links: { from: number; to: number }[]
  /** 일부만 꾸밀 수 없는 코드와 주소 */
  solid: { from: number; to: number }[]
  plain: string
}

const EMPHASIS: readonly Kind[] = ['strike', 'strong', 'em']
const TAGS = KINDS.filter((kind) => !EMPHASIS.includes(kind))
const blank = (letter: string | undefined) => letter === undefined || /\s/.test(letter)

function read(content: string, env: Env): View {
  const { tokens, plain } = parseInline(content, env)
  const view: View = { text: '', formats: Object.fromEntries(KINDS.map((kind) => [kind, []])) as unknown as Formats, items: [], links: [], solid: [], plain }
  const open: (Item | { from: number; to: number; auto: boolean })[] = []
  for (const token of tokens) {
    const from = view.text.length
    if (token.nesting > 0) {
      const format = formatOf(token)
      open.push(format ? { ...format, from, to: from } : { from, to: from, auto: token.info === 'auto' })
    } else if (token.nesting < 0) {
      const item = open.pop()!
      item.to = from
      if ('kind' in item) view.items.push(item)
      else (item.auto ? view.solid : view.links).push(item)
    } else {
      if (token.type === 'text' || token.type === 'code_inline') view.text += token.content
      else if (token.type === 'softbreak' || token.type === 'hardbreak') view.text += '\n'
      if (token.type === 'code_inline') view.solid.push({ from, to: view.text.length })
    }
    for (let index = from; index < view.text.length; index += 1) {
      for (const kind of KINDS) view.formats[kind][index] = null
      // 겹쳐 있으면 안쪽 것이 보인다.
      for (const item of open) if ('kind' in item) view.formats[item.kind][index] = item.value
    }
  }
  return view
}

/** 눈에 보이는 글자의 서식이 같은가. 빈칸의 굵기까지는 따지지 않는다. */
const agrees = (view: View, formats: Formats, kinds: readonly Kind[]) =>
  kinds.every((kind) => view.formats[kind].every((value, index) => value === formats[kind][index] || blank(view.text[index])))

/** 글 토막 하나를 고치는 동안 쓰는 작업대. 고친 결과를 매번 다시 해석해 본문이 그대로인지 확인한다. */
class Bench {
  private readonly views = new Map<string, View>()
  private readonly probes = new Map<string, Map<number, number>>()
  private readonly marker: string

  constructor(private readonly env: Env, content: string) {
    let code = 0xe000
    while (content.includes(String.fromCharCode(code))) code += 1
    this.marker = String.fromCharCode(code)
  }

  view(content: string): View {
    let view = this.views.get(content)
    if (!view) this.views.set(content, view = read(content, this.env))
    return view
  }

  /** 원본의 이 자리에 넣은 글자가 화면에서는 몇 번째인지. 넣을 수 없는 자리면 -1 */
  private probe(content: string, at: number): number {
    let known = this.probes.get(content)
    if (!known) this.probes.set(content, known = new Map())
    let index = known.get(at)
    if (index === undefined) {
      const { text } = read(content.slice(0, at) + this.marker + content.slice(at), this.env)
      index = text.indexOf(this.marker)
      if (text.slice(0, index) + text.slice(index + 1) !== this.view(content).text) index = -1
      known.set(at, index)
    }
    return index
  }

  /** 화면의 글자 위치에 해당하는 원본의 자리들. 서식 기호의 안과 밖처럼 여럿일 수 있다. */
  private places(content: string, target: number): number[] {
    let [low, high] = [0, content.length]
    while (low < high) {
      const middle = (low + high) >> 1
      let next = middle
      while (next < high && this.probe(content, next) < 0) next += 1
      if (next < high && this.probe(content, next) < target) low = next + 1
      else high = middle
    }
    const found: number[] = []
    for (let at = low; at <= content.length; at += 1) {
      const index = this.probe(content, at)
      if (index > target) break
      // 줄 앞의 들여쓰기는 화면에 없다. 그 앞이 아니라 글자 바로 앞에 넣는다.
      if (index === target && !(content[at] === ' ' && this.view(content).text[target] !== ' ')) found.push(at)
    }
    return found
  }

  /** 기호 한 쌍을 넣어 본다. 다른 것이 달라지지 않는 자리가 없으면 null */
  private insert(content: string, from: number, to: number, kind: Kind, value: string, [open, close]: [string, string]): string | null {
    const before = this.view(content)
    const formats = { ...before.formats, [kind]: before.formats[kind].map((old, index) => (index >= from && index < to ? value : old)) }
    const ends = this.places(content, to).reverse()
    for (const start of this.places(content, from)) {
      for (const end of ends) {
        if (end < start) continue
        const next = content.slice(0, start) + open + content.slice(start, end) + close + content.slice(end)
        const after = this.view(next)
        if (after.plain === before.plain && agrees(after, formats, KINDS)) return next
      }
    }
    return null
  }

  private wrap(content: string, from: number, to: number, kind: Kind, value: string, fallback = true): string | null {
    const { text, items, links } = this.view(content)
    const trim = EMPHASIS.includes(kind) ? /\s/ : /\n/
    while (from < to && trim.test(text[from]!)) from += 1
    while (from < to && trim.test(text[to - 1]!)) to -= 1
    if (!text.slice(from, to).trim()) return content
    const split = (at: number, last: boolean) => {
      const next = this.wrap(content, from, at, kind, value, last)
      return next === null ? null : this.wrap(next, at, to, kind, value, last)
    }
    const others = [...items, ...links]
    // 다른 서식이나 링크의 경계를 넘으면 경계에서 나눈다.
    for (const other of others) {
      if (other.from < from && from < other.to && other.to < to) return split(other.to, fallback)
      if (from < other.from && other.from < to && to < other.to) return split(other.from, fallback)
    }
    const [first, ...rest] = markups(kind, value)
    const whole = this.insert(content, from, to, kind, value, first!)
    if (whole !== null) return whole
    if (EMPHASIS.includes(kind)) {
      const inside = others.flatMap((other) => [other.from, other.to]).find((at) => at > from && at < to)
      const parts = inside === undefined ? null : split(inside, false)
      if (parts !== null) return parts
    }
    for (const markup of fallback ? rest : []) {
      const next = this.insert(content, from, to, kind, value, markup)
      if (next !== null) return next
    }
    return null
  }

  private unwrap(content: string, item: Item): string | null {
    const before = this.view(content)
    const kept = KINDS.filter((kind) => kind !== item.kind)
    const without = ([a, b]: [number, number], [c, d]: [number, number]) => {
      const next = content.slice(0, a) + content.slice(b, c) + content.slice(d)
      const after = this.view(next)
      return after.plain === before.plain && agrees(after, before.formats, kept) && after.items.length < before.items.length ? next : null
    }
    if (item.tags) return without(...item.tags)
    const size = item.kind === 'em' ? 1 : 2
    const signs = item.kind === 'strike' ? ['~~'] : ['*'.repeat(size), '_'.repeat(size)]
    const around = (places: number[]) => [...new Set(places.flatMap((at) => [at - size, at]))].filter((at) => signs.includes(content.slice(at, at + size)))
    const ends = around(this.places(content, item.to))
    for (const start of around(this.places(content, item.from))) {
      for (const end of ends) {
        if (end < start + size || content[start] !== content[end]) continue
        const next = without([start, start + size], [end, end + size])
        // 옆에 있는 다른 짝을 풀었을 수도 있다.
        if (next !== null && !this.view(next).items.some(({ kind, from, to }) => kind === item.kind && from === item.from && to === item.to)) return next
      }
    }
    return null
  }

  /** 정한 종류의 서식을 풀었다가 목표대로 다시 입힌다. 닿아 있는 서식까지 함께 다루어 조각나지 않게 한다. wide면 빈칸 너머의 것도 닿은 것으로 본다. */
  private rebuild(content: string, from: number, to: number, kinds: readonly Kind[], target: Formats, wide: boolean): string | null {
    const { text } = this.view(content)
    for (;;) {
      let [left, right] = [from, to]
      while (wide && left > 0 && blank(text[left - 1])) left -= 1
      while (wide && right < text.length && blank(text[right])) right += 1
      const items = this.view(content).items.filter((item) => kinds.includes(item.kind) && item.from < item.to && item.from <= right && item.to >= left)
      if (!items.length) break
      // 강조 기호는 옆에 태그가 있어야 성립하기도 하므로 먼저 푼다.
      items.sort((a, b) => Number(EMPHASIS.includes(b.kind)) - Number(EMPHASIS.includes(a.kind)))
      let next: string | null = null
      for (const item of items) {
        next = this.unwrap(content, item)
        if (next === null) continue
        from = Math.min(from, item.from)
        to = Math.max(to, item.to)
        break
      }
      if (next === null) return null
      content = next
    }
    for (const kind of kinds) {
      for (let start = from; start < to;) {
        const value = target[kind][start]!
        let end = start + 1
        // 빈칸을 사이에 둔 같은 서식은 하나로 잇는다.
        for (let at = end; at < to && (target[kind][at] === value || (value !== null && blank(text[at]))); at += 1) if (target[kind][at] === value) end = at + 1
        if (value !== null) {
          const next = this.wrap(content, start, end, kind, value)
          if (next === null) return null
          content = next
        }
        start = end
      }
    }
    return content
  }

  apply(content: string, from: number, to: number, change: Change): string | null {
    const view = this.view(content)
    const target = { ...view.formats }
    const kinds = KINDS.filter((kind) => change[kind] !== undefined)
    for (const kind of kinds) target[kind] = view.formats[kind].map((old, index) => (index >= from && index < to ? change[kind]! : old))
    if (agrees(view, target, KINDS)) return content
    // 원본을 적게 건드리는 방법부터 해 보고, 뒤의 것은 더 짧을 때만 쓴다.
    const all = [...TAGS, ...EMPHASIS]
    const results = [kinds, all].flatMap((each) => [false, true].map((wide) => this.rebuild(content, from, to, each, target, wide)))
    return results.filter((result) => result !== null && this.view(result).plain === view.plain && agrees(this.view(result), target, KINDS))
      .reduce((best, result) => (best === null || result!.length < best.length ? result : best), null)
  }
}

/** 앞뒤 빈칸을 빼고, 나눌 수 없는 코드와 주소는 전체로 넓힌다. 남는 글자가 없으면 null */
function fit(view: View, from: number, to: number): { from: number; to: number } | null {
  to = Math.min(to, view.text.length)
  while (from < to && blank(view.text[from])) from += 1
  while (from < to && blank(view.text[to - 1])) to -= 1
  if (from >= to) return null
  for (const solid of view.solid) {
    if (solid.from >= to || solid.to <= from) continue
    from = Math.min(from, solid.from)
    to = Math.max(to, solid.to)
  }
  return { from, to }
}

interface Edit { line: number; from: number; to: number; text: string }

const cellText = (raw: string) => raw.trim().replaceAll('\\|', '|')

/** 바뀐 글 토막을 원본의 어느 줄 어디에 적을지 정한다. */
function locate(lines: string[], inlines: Inline[], at: number, next: string): Edit[] | null {
  const { content, line, cell } = inlines[at]!
  if (cell === null) {
    const [before, after] = [content.split('\n'), next.split('\n')]
    const edits: Edit[] = []
    for (const [index, old] of before.entries()) {
      if (old === after[index]) continue
      const source = lines[line + index] ?? ''
      const exact = source.lastIndexOf(old)
      // 탭 들여쓰기는 해석하면서 빈칸으로 바뀐다.
      const found = exact >= 0 ? exact : source.lastIndexOf(old.trim())
      if (found < 0) return null
      edits.push({ line: line + index, from: found, to: found + (exact >= 0 ? old : old.trim()).length, text: exact >= 0 ? after[index]! : after[index]!.trim() })
    }
    return edits
  }
  const source = lines[line]!
  const parts: { from: number; raw: string }[] = []
  let start = 0
  for (let index = 0; index <= source.length; index += 1) {
    if (index < source.length && (source[index] !== '|' || source[index - 1] === '\\')) continue
    parts.push({ from: start, raw: source.slice(start, index) })
    start = index + 1
  }
  const row = inlines.slice(at - cell).filter((other, index) => other.line === line && other.cell === index).map((other) => other.content)
  // 인용이나 목록의 기호, 맨 앞의 칸막이 때문에 첫 칸이 밀려 있을 수 있다.
  const shift = parts.findIndex((_, first) => row.every((text, index) => {
    const own = cellText(parts[first + index]?.raw ?? '')
    return own === text || (index === 0 && first === 0 && text !== '' && own.endsWith(text))
  }))
  const part = parts[shift + cell]
  const old = content.replaceAll('|', '\\|')
  const found = shift < 0 || !part ? -1 : part.raw.lastIndexOf(old)
  return found < 0 ? null : [{ line, from: part!.from + found, to: part!.from + found + old.length, text: next.replaceAll('|', '\\|') }]
}

function write(source: string, inlines: Inline[], changed: ReadonlyMap<number, string>): string | null {
  const lines = source.split('\n')
  const edits: Edit[] = []
  for (const [at, next] of changed) {
    const found = locate(lines, inlines, at, next)
    if (!found) return null
    edits.push(...found)
  }
  // 같은 줄에서는 뒤에서부터 바꿔야 앞의 위치가 밀리지 않는다.
  edits.sort((a, b) => b.from - a.from)
  for (const { line, from, to, text } of edits) lines[line] = lines[line]!.slice(0, from) + text + lines[line]!.slice(to)
  return lines.join('\n')
}

/** 화면에서 고른 글자의 서식을 바꾼 문서. 본문이 달라지지 않는다고 확인된 것만 돌려주고, 아무것도 넣을 수 없으면 null이다. */
export function annotate(source: string, spans: Span[], change: Change): { text: string; missed: boolean } | null {
  const document = parseDocument(source)
  const { inlines, env } = document
  const changed = new Map<number, string>()
  let missed = false
  for (const { at, from, to } of spans) {
    const content = inlines[at]?.content
    if (content === undefined) continue
    const bench = new Bench(env, content)
    const range = fit(bench.view(content), from, to)
    const next = range && bench.apply(content, range.from, range.to, change)
    if (range && next === null) missed = true
    else if (next !== null && next !== content) changed.set(at, next)
  }
  const attempt = (part: ReadonlyMap<number, string>): string | null => {
    const text = write(source, inlines, part)
    if (text === null) return null
    const after = parseDocument(text)
    return after.plain === document.plain && after.inlines.every((inline, at) => inline.content === (part.get(at) ?? inlines[at]!.content)) ? text : null
  }
  const text = attempt(changed)
  if (text !== null) return changed.size || !missed ? { text, missed } : null
  // 하나 때문에 모두 실패했을 수 있다. 되는 것만 모은다.
  const good = new Map<number, string>()
  let result: string | null = null
  for (const [at, next] of changed) {
    const tried = attempt(new Map([...good, [at, next]]))
    if (tried === null) continue
    good.set(at, next)
    result = tried
  }
  return result === null ? null : { text: result, missed: true }
}

/** 고른 글자 전체에 똑같이 걸린 서식 */
export function commonFormats(source: string, spans: Span[]): Change {
  const { inlines, env } = parseDocument(source)
  const common: Change = {}
  let first = true
  for (const span of spans) {
    const content = inlines[span.at]?.content
    if (content === undefined) continue
    const view = read(content, env)
    const range = fit(view, span.from, span.to)
    if (!range) continue
    for (let index = range.from; index < range.to; index += 1) {
      if (blank(view.text[index])) continue
      for (const kind of KINDS) {
        const value = view.formats[kind][index]!
        if (first) common[kind] = value
        else if (common[kind] !== value) common[kind] = null
      }
      first = false
    }
  }
  return common
}

/** 한 글자에 걸린 서식과 그것이 이어지는 범위 */
export function formatsAt(source: string, at: number, index: number): { kind: Kind; value: string; span: Span }[] {
  const { inlines, env } = parseDocument(source)
  const content = inlines[at]?.content
  if (content === undefined) return []
  const { text, formats } = read(content, env)
  return KINDS.flatMap((kind) => {
    const value = formats[kind][index]
    if (value === undefined || value === null) return []
    const same = (place: number) => formats[kind][place] === value || (place >= 0 && place < text.length && blank(text[place]))
    let [from, to] = [index, index + 1]
    while (same(from - 1)) from -= 1
    while (same(to)) to += 1
    return [{ kind, value, span: { at, from, to } }]
  })
}
