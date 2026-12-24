/** VSCO 2 Community Edition(CC0)에서 받을 기본 악기 */
export const ORCHESTRA = {
  source: 'vsco2',
  repository: 'sgossner/VSCO-2-CE',
  commit: '6dd651d55dde97fd4028699be9d4481f26917891',
  title: 'VSCO 2 Community Edition',
} as const

export interface OrchestraItem {
  name: string
  program: number
  drums?: boolean
  /** 길게 끄는 소리. 반복 구간을 찾아 둔다. */
  sustained?: boolean
  oneShot?: boolean
  /** SFZ의 음이름이 실제 소리와 다를 때 옮길 반음 수 */
  transpose?: number
  /** 원래 음마다 녹음이 어긋난 정도(센트) */
  cents?: Record<number, number>
  /** SFZ 이름과 맡을 음 범위. 범위가 없으면 SFZ에 적힌 대로 쓴다. */
  parts: { sfz: string; low?: number; high?: number }[]
}

const one = (name: string, program: number, sfz: string, extra: Partial<OrchestraItem> = {}): OrchestraItem =>
  ({ name, program, parts: [{ sfz }], ...extra })
const held = { sustained: true }
const struck = { oneShot: true }
/** SFZ에 기보음으로 적혀 있어 실제로는 한 옥타브 높게 울린다. */
const octaveUp = { transpose: 12 }

/** 음색 번호가 같으면 먼저 나온 것을 자동으로 고른다. */
export const ORCHESTRA_ITEMS: OrchestraItem[] = [
  {
    name: '현악 합주', program: 48, sustained: true,
    parts: [
      { sfz: 'ContrabassSusVB', high: 39 }, { sfz: 'CelloEnsSusVib', low: 40, high: 54 },
      { sfz: 'ViolaEnsSusVib', low: 55, high: 66 }, { sfz: 'ViolinEnsSusVib', low: 67 },
    ],
  },
  {
    name: '금관 합주', program: 61, sustained: true,
    parts: [{ sfz: 'TubaSus', high: 40 }, { sfz: 'TromboneSus', low: 41, high: 57 }, { sfz: 'TrumpetSus', low: 58 }],
  },
  one('바이올린 독주', 40, 'SViolinVib', held),
  one('바이올린 합주', 48, 'ViolinEnsSusVib', held),
  one('바이올린 합주 (트레몰로)', 44, 'ViolinEnsTrem', held),
  one('바이올린 합주 (피치카토)', 45, 'ViolinEnsPizz'),
  one('바이올린 합주 (스피카토)', 48, 'ViolinEnsSpic'),
  one('비올라 합주', 41, 'ViolaEnsSusVib', held),
  one('비올라 합주 (피치카토)', 45, 'ViolaEnsPizz'),
  one('비올라 합주 (스피카토)', 41, 'ViolaEnsSpic'),
  one('첼로 합주', 42, 'CelloEnsSusVib', held),
  one('첼로 합주 (피치카토)', 45, 'CelloEnsPizz'),
  one('첼로 합주 (스피카토)', 42, 'CelloEnsSpic'),
  one('콘트라베이스', 43, 'ContrabassSusVB', held),
  one('콘트라베이스 (피치카토)', 32, 'ContrabassPizz'),
  one('하프', 46, 'Harp'),
  one('플루트', 73, 'FluteSusVib', held),
  one('피콜로', 72, 'PiccoloSus', { ...held, ...octaveUp }),
  one('오보에', 68, 'OboeSusVib', held),
  one('클라리넷', 71, 'ClarinetSus', held),
  one('바순', 70, 'BassoonSus', held),
  one('프렌치 호른', 60, 'FHornSus', held),
  one('트럼펫', 56, 'TrumpetSus', held),
  one('트롬본', 57, 'TromboneSus', held),
  one('튜바', 58, 'TubaSus', held),
  one('팀파니', 47, 'Timpani', { ...struck, cents: { 42: -54, 46: 80, 49: 48, 52: 43, 54: 60 } }),
  one('글로켄슈필', 9, 'Glockenspiel', { ...struck, ...octaveUp }),
  one('마림바', 12, 'Marimba', struck),
  one('실로폰', 13, 'Xylophone', { ...struck, ...octaveUp }),
  one('튜블러 벨', 14, 'TubularBells', struck),
  one('업라이트 피아노', 0, 'VSUpright1'),
  one('파이프 오르간', 19, 'OrganQuiet', held),
  one('관현악 타악기', 0, 'GM-StylePerc', { drums: true, oneShot: true }),
]
