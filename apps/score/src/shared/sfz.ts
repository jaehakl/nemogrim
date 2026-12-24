import type { Region } from './instrument'
import { parsePitch } from './song'

/** SFZ에서 이 앱이 쓰는 값만 읽는다. */
export interface SfzInstrument {
  attack: number
  release: number
  regions: Region[]
}

type Opcodes = Record<string, string>

/** 값에 빈칸이 들어갈 수 있으므로 다음 `이름=` 앞까지를 값으로 본다. */
function readOpcodes(line: string): Opcodes {
  const result: Opcodes = {}
  for (const match of line.matchAll(/([A-Za-z_]\w*)=(.*?)(?=\s+[A-Za-z_]\w*=|$)/g)) result[match[1]] = match[2].trim()
  return result
}

const SCOPES = ['global', 'master', 'group', 'region'] as const

export function parseSfz(text: string): SfzInstrument {
  const levels: Record<(typeof SCOPES)[number], Opcodes> = { global: {}, master: {}, group: {}, region: {} }
  const control: Opcodes = {}
  let target: Opcodes = {}
  const found: Opcodes[] = []
  const finish = () => {
    if (levels.region.sample) found.push({ ...levels.global, ...levels.master, ...levels.group, ...levels.region })
    levels.region = {}
  }
  for (const raw of text.split(/\r?\n/)) {
    for (const part of raw.replace(/\/\/.*/, '').split(/(<\w+>)/)) {
      const header = /^<(\w+)>$/.exec(part)?.[1]
      if (!header) {
        Object.assign(target, readOpcodes(part))
        continue
      }
      finish()
      const depth = SCOPES.indexOf(header as (typeof SCOPES)[number])
      if (depth === -1) {
        target = header === 'control' ? control : {}
        continue
      }
      // 윗 단계가 새로 시작하면 아랫 단계의 값은 사라진다.
      for (const scope of SCOPES.slice(depth)) levels[scope] = {}
      target = levels[SCOPES[depth]]
    }
  }
  finish()

  const number = (value: string | undefined, fallback: number) => {
    const parsed = value === undefined ? NaN : Number(value)
    return Number.isFinite(parsed) ? parsed : fallback
  }
  const key = (value: string | undefined, fallback: number) => (value === undefined ? fallback : (parsePitch(value) ?? fallback))
  const regions = found.map((codes): Region => {
    const single = key(codes.key, -1)
    const root = key(codes.pitch_keycenter, single >= 0 ? single : 60)
    return {
      file: `${control.default_path ?? ''}${codes.sample}`.replaceAll('\\', '/'),
      low: key(codes.lokey, Math.max(single, 0)), high: key(codes.hikey, single >= 0 ? single : 127),
      root, cents: -number(codes.tune, 0),
      velocityLow: number(codes.lovel, 0), velocityHigh: number(codes.hivel, 127), gain: number(codes.volume, 0), loop: null,
    }
  })
  return { attack: number(found[0]?.ampeg_attack, 0.001), release: number(found[0]?.ampeg_release, 0.3), regions }
}
