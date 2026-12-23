import MarkdownIt from 'markdown-it'

/** 문서 속 HTML은 글자 그대로 보여준다. 스크립트나 외부 요청이 끼어들 수 없다. */
const parser = new MarkdownIt({ html: false, linkify: true })

const LOCAL_IMAGE = /^(?![a-z][a-z0-9+.-]*:|\/\/|[\\/#])/i

export const renderMarkdown = (text: string): string => parser.render(text)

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
