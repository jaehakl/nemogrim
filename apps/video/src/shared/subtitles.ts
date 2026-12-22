import type { SubtitleFormat } from './types'

export interface Cue {
  startMs: number
  endMs: number
  text: string
}

export const SUBTITLE_EXTENSIONS: Record<string, SubtitleFormat> = {
  '.srt': 'srt', '.vtt': 'vtt', '.smi': 'smi', '.sami': 'smi', '.ass': 'ass', '.ssa': 'ass',
}

/** UTF-8/UTF-16을 먼저 보고, 아니면 한국어 자막에 흔한 CP949로 읽는다. */
export function decodeSubtitle(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('euc-kr').decode(bytes)
  }
}

const ENTITIES: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function plainText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#\d+|\w+);?/g, (match, name: string) =>
      name.startsWith('#') ? String.fromCodePoint(Number(name.slice(1))) : (ENTITIES[name.toLowerCase()] ?? match))
    .split('\n').map((line) => line.trim()).filter(Boolean).join('\n')
}

/** `1:02:03,456`, `02:03.45` 형식의 시각. */
function parseTime(value: string): number {
  const [clock, fraction = '0'] = value.trim().split(/[.,]/)
  const seconds = clock.split(':').reduce((sum, part) => sum * 60 + Number(part), 0)
  return seconds * 1000 + Math.round(Number(`0.${fraction}`) * 1000)
}

function parseSrtOrVtt(text: string): Cue[] {
  const cues: Cue[] = []
  for (const block of text.split(/\n[ \t]*\n/)) {
    const lines = block.split('\n')
    const timing = lines.findIndex((line) => line.includes('-->'))
    if (timing < 0) continue
    const match = /([\d:]+[.,]?\d*)\s*-->\s*([\d:]+[.,]?\d*)/.exec(lines[timing])
    if (!match) continue
    const content = plainText(lines.slice(timing + 1).join('\n').replace(/\{\\[^}]*\}/g, ''))
    if (content) cues.push({ startMs: parseTime(match[1]), endMs: parseTime(match[2]), text: content })
  }
  return cues
}

function parseSmi(text: string): Cue[] {
  const marks = [...text.matchAll(/<sync\s+start\s*=\s*["']?(-?\d+)[^>]*>([\s\S]*?)(?=<sync\b|<\/body|$)/gi)]
    .map((match) => {
      // 여러 언어가 섞인 파일은 한국어 문단을 우선한다.
      const paragraphs = [...match[2].matchAll(/<p\b([^>]*)>([\s\S]*?)(?=<p\b|$)/gi)]
      return {
        at: Number(match[1]),
        parts: paragraphs.length
          ? paragraphs.map((part) => ({ korean: /class\s*=\s*["']?\w*kr/i.test(part[1]), text: plainText(part[2].replace(/\n/g, ' ')) }))
          : [{ korean: false, text: plainText(match[2].replace(/\n/g, ' ')) }],
      }
    })
  const hasKorean = marks.some((mark) => mark.parts.some((part) => part.korean && part.text))
  const lines = marks
    .map((mark) => ({ at: mark.at, parts: hasKorean ? mark.parts.filter((part) => part.korean) : mark.parts }))
    .filter((mark) => mark.parts.length)
    .map((mark) => ({ at: mark.at, text: mark.parts.map((part) => part.text).filter(Boolean).join('\n') }))
    .sort((a, b) => a.at - b.at)
  return lines.flatMap((line, index) =>
    line.text ? [{ startMs: line.at, endMs: lines[index + 1]?.at ?? line.at + 5000, text: line.text }] : [])
}

function parseAss(text: string): Cue[] {
  let format: string[] = []
  let inEvents = false
  const cues: Cue[] = []
  for (const line of text.split('\n')) {
    if (line.startsWith('[')) inEvents = /^\[events\]/i.test(line)
    if (!inEvents) continue
    if (/^format:/i.test(line)) {
      format = line.slice(7).split(',').map((name) => name.trim().toLowerCase())
    } else if (/^dialogue:/i.test(line) && format.length) {
      const fields = line.slice(9).split(',')
      const content = fields.slice(format.length - 1).join(',')
      // 벡터 그림(\p1)은 글자가 아니다.
      if (/\{[^}]*\\p[1-9]/.test(content)) continue
      const plain = plainText(content.replace(/\{[^}]*\}/g, '').replace(/\\N/gi, '\n').replace(/\\h/g, ' '))
      if (plain) {
        cues.push({
          startMs: parseTime(fields[format.indexOf('start')]),
          endMs: parseTime(fields[format.indexOf('end')]),
          text: plain,
        })
      }
    }
  }
  return cues
}

export function parseSubtitle(source: string, format: SubtitleFormat): Cue[] {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const cues = format === 'smi' ? parseSmi(text) : format === 'ass' ? parseAss(text) : parseSrtOrVtt(text)
  return cues
    .filter((cue) => Number.isFinite(cue.startMs) && cue.endMs > cue.startMs)
    .sort((a, b) => a.startMs - b.startMs)
}

export function cueTextAt(cues: readonly Cue[], timeMs: number): string {
  return cues.filter((cue) => cue.startMs <= timeMs && timeMs < cue.endMs).map((cue) => cue.text).join('\n')
}
