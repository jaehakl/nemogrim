import MarkdownIt, { type Env, type Token } from 'markdown-it'

/** 문서 속 HTML은 글자 그대로 보여준다. 스크립트나 외부 요청이 끼어들 수 없다. */
const parser = new MarkdownIt({ html: false, linkify: true })

/** 보기 화면에서 넣을 수 있는 서식 */
export const KINDS = ['note', 'mark', 'color', 'underline', 'strike', 'strong', 'em'] as const
export type Kind = (typeof KINDS)[number]

/** 글자에 걸린 서식 하나. value는 색이나 메모이고, 정할 것이 없는 서식은 빈 문자열이다. */
export interface Format {
  kind: Kind
  value: string
  /** 태그로 적은 서식이면 여는 태그와 닫는 태그의 [시작, 끝] */
  tags?: [open: [number, number], close: [number, number]]
}

const COLOR = '#[0-9a-f]{3,8}|[a-z]{3,20}'
/** 여기에 정확히 맞는 태그만 알아본다. 값은 색 이름과 메모뿐이라 다른 속성이나 주소가 끼어들 수 없다. */
const TAG = new RegExp(
  '<(?:(u|ins|strong|b|em|i|s|del)' +
  `|(mark)(?:\\s+style="\\s*background(?:-color)?\\s*:\\s*(${COLOR})\\s*;?\\s*")?` +
  `|(span)\\s+(?:style="\\s*color\\s*:\\s*(${COLOR})\\s*;?\\s*"|title="([^"\\n]*)"))\\s*>`, 'iy')
const SIMPLE: Record<string, Kind> = { u: 'underline', ins: 'underline', strong: 'strong', b: 'strong', em: 'em', i: 'em', s: 'strike', del: 'strike' }
const EMPHASIS: Record<string, Kind> = { strong_open: 'strong', em_open: 'em', s_open: 'strike' }

// 표의 칸막이와 코드 기호가 메모에 있어도 문서의 구조가 바뀌지 않게 한다.
const encodeNote = (text: string) => text.replace(/[&<>"`|\r\n]/g, (letter) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[letter] ?? `&#${letter.charCodeAt(0)};`)
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"' }
const decodeNote = (text: string) => text.replace(/&(?:(amp|lt|gt|quot)|#(\d{1,7}));/g, (whole, name: string | undefined, code: string) =>
  name ? NAMED[name]! : Number(code) > 0 && Number(code) <= 0x10ffff ? String.fromCodePoint(Number(code)) : whole)

/** 서식을 적는 방법. 앞의 것을 먼저 쓰고, 문법에 맞지 않는 자리에서만 다음 것을 쓴다. */
export function markups(kind: Kind, value: string): [open: string, close: string][] {
  switch (kind) {
    case 'mark': return [[value ? `<mark style="background:${value}">` : '<mark>', '</mark>']]
    case 'color': return [[`<span style="color:${value}">`, '</span>']]
    case 'note': return [[`<span title="${encodeNote(value)}">`, '</span>']]
    case 'underline': return [['<u>', '</u>']]
    case 'strong': return [['**', '**'], ['<strong>', '</strong>']]
    case 'em': return [['*', '*'], ['<em>', '</em>']]
    case 'strike': return [['~~', '~~'], ['<s>', '</s>']]
  }
}

parser.inline.ruler.before('autolink', 'format', (state, silent) => {
  const { pos: start, posMax: max, src } = state
  if (src.charCodeAt(start) !== 0x3c) return false
  TAG.lastIndex = start
  const found = TAG.exec(src)
  const inner = start + (found?.[0].length ?? 0)
  if (!found || inner > max) return false
  const [, simple, mark, background, , color, note] = found
  const name = (simple ?? mark ?? 'span').toLowerCase()
  const close = `</${name}>`
  // 링크처럼 짝을 먼저 찾고 안쪽만 따로 해석한다. 다른 서식과 엇갈려 겹칠 수 없다.
  let end = -1
  state.pos = inner
  while (state.pos < max) {
    if (state.pos + close.length <= max && src.slice(state.pos, state.pos + close.length).toLowerCase() === close) {
      end = state.pos
      break
    }
    state.md.inline.skipToken(state)
  }
  if (end < 0) {
    state.pos = start
    return false
  }
  const after = end + close.length
  if (!silent) {
    const kind = simple ? SIMPLE[name]! : mark ? 'mark' : color ? 'color' : 'note'
    const value = background ?? color ?? (note === undefined ? '' : decodeNote(note))
    const token = state.push('format_open', name, 1)
    token.meta = { kind, value, tags: [[start, inner], [end, after]] } satisfies Format
    if (background) token.attrs = [['style', `background:${background}`]]
    if (color) token.attrs = [['style', `color:${color}`]]
    if (kind === 'note') token.attrs = [['class', 'note'], ['title', value]]
    state.pos = inner
    state.posMax = end
    state.md.inline.tokenize(state)
    state.push('format_close', name, -1)
  }
  state.pos = after
  state.posMax = max
  return true
})

// href가 있으면 링크 위에서 끌어도 글자가 골라지지 않는다. 어차피 눌러서 열지 않으므로 주소는 보여주기만 한다.
parser.renderer.rules.link_open = (tokens, index, options, _env, self) => {
  const token = tokens[index]!
  const href = token.attrGet('href') ?? ''
  token.attrs = [['data-href', href], ['title', token.attrGet('title') || href]]
  return self.renderToken(tokens, index, options)
}

/** 여는 토큰이 뜻하는 서식 */
export const formatOf = (token: Token): Format | null =>
  token.type === 'format_open' ? (token.meta as unknown as Format) : EMPHASIS[token.type] ? { kind: EMPHASIS[token.type]!, value: '' } : null
const isFormat = (token: Token) => token.type.startsWith('format_') || /^(strong|em|s)_(open|close)$/.test(token.type)

/** 화면의 글자가 문서의 몇 번째 글 토막에서 왔는지 적어 둔다. */
parser.core.ruler.push('label', (state) => {
  if (state.inlineMode) return
  let at = 0
  for (const token of state.tokens) {
    if (token.type !== 'inline') continue
    const [open, close] = [new state.Token('at_open', 'span', 1), new state.Token('at_close', 'span', -1)]
    open.attrs = [['data-at', String(at++)]]
    token.children = [open, ...token.children!, close]
  }
})

/** 가장 바깥 블록마다 나눈 HTML. 한 곳을 고쳤을 때 그 블록만 다시 그리기 위해서다. */
export function renderBlocks(text: string): string[] {
  const env: Env = {}
  const tokens = parser.parse(text, env)
  const blocks: string[] = []
  let [start, depth] = [0, 0]
  tokens.forEach((token, index) => {
    depth += token.nesting
    if (depth > 0) return
    blocks.push(parser.renderer.render(tokens.slice(start, index + 1), parser.options, env))
    start = index + 1
  })
  return blocks
}

export const renderMarkdown = (text: string): string => renderBlocks(text).join('')

/** 서식이 없는 것처럼 그린 HTML. 서식을 넣기 전과 후가 같아야 본문이 그대로인 것이다. */
const plain = (tokens: Token[], env: Env) => parser.renderer.renderInline(tokens.filter((token) => !isFormat(token)), parser.options, env)

export interface Inline {
  content: string
  /** 문서에서의 줄 */
  line: number
  /** 표의 칸이면 몇 번째 칸인지 */
  cell: number | null
}

export interface Parsed {
  inlines: Inline[]
  plain: string
  /** 글 토막을 따로 해석할 때 쓰는 링크 주소 모음 */
  env: Env
}

export function parseDocument(text: string): Parsed {
  const env: Env = {}
  const tokens = parser.parse(text, env)
  const inlines: Inline[] = []
  let [row, cell] = [0, 0]
  for (const token of tokens) {
    if (token.type === 'tr_open') [row, cell] = [token.map![0], 0]
    if (token.type !== 'inline') continue
    inlines.push({ content: token.content, line: token.map?.[0] ?? row, cell: token.map ? null : cell++ })
    token.children = token.children!.filter((child) => !isFormat(child))
  }
  return { inlines, plain: parser.renderer.render(tokens, parser.options, env), env }
}

export function parseInline(content: string, env: Env): { tokens: Token[]; plain: string } {
  const tokens = parser.parseInline(content, env)[0]?.children ?? []
  return { tokens, plain: plain(tokens, env) }
}

const LOCAL_IMAGE = /^(?![a-z][a-z0-9+.-]*:|\/\/|[\\/#])/i

/** 문서와 같은 위치를 기준으로 한 그림 경로. 웹 주소와 절대 경로는 읽지 않는다. */
export function localImage(source: string, folder: string): string | null {
  if (!LOCAL_IMAGE.test(source) || !source) return null
  let decoded: string
  try {
    decoded = decodeURIComponent(source.split(/[?#]/)[0]!)
  } catch {
    return null
  }
  if (/^[a-z]:/i.test(decoded) || decoded.startsWith('\\')) return null
  const parts = folder.replace(/\\$/, '').split('\\')
  const depth = parts.length
  for (const part of decoded.split(/[\\/]/)) {
    if (part === '..') parts.pop()
    else if (part && part !== '.') parts.push(part)
    // 문서보다 두 단계 넘게 위로 올라가는 주소는 따라가지 않는다.
    if (parts.length < Math.max(1, depth - 2)) return null
  }
  return parts.join('\\')
}
