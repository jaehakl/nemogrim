import createModule from 'verovio/wasm'
import { VerovioToolkit } from 'verovio/esm'
import { limitKeys } from './drumKeys'

export type Request =
  | { id: number; type: 'load'; xml: string; drums: boolean[]; landscape: boolean }
  | { id: number; type: 'page'; page: number }
export type Response = { id: number; value: number | string } | { id: number; error: string }

const ready = createModule().then((module: unknown) => new VerovioToolkit(module as never))
/** A4. Verovio의 길이 단위는 0.1mm */
const PAGE = { width: 2100, height: 2970 }

/** 배율 100이면 보표 높이가 7.2mm다. 한 단이 한 쪽에 들어가도록 보표가 많을수록 작게 그린다. */
const scaleFor = (staves: number, landscape: boolean) => Math.round(Math.min(75, Math.max(18, ((landscape ? 0.65 : 1) * 1350) / Math.max(1, staves))))

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  try {
    const toolkit = await ready
    if (data.type === 'page') {
      self.postMessage({ id: data.id, value: toolkit.renderToSVG(data.page) } satisfies Response)
      return
    }
    const scale = scaleFor(data.drums.length, data.landscape)
    const [width, height] = data.landscape ? [PAGE.height, PAGE.width] : [PAGE.width, PAGE.height]
    toolkit.setOptions({
      scale, pageWidth: Math.round((width * 100) / scale), pageHeight: Math.round((height * 100) / scale),
      pageMarginLeft: Math.round(10000 / scale), pageMarginRight: Math.round(10000 / scale),
      pageMarginTop: Math.round(12000 / scale), pageMarginBottom: Math.round(10000 / scale),
      breaks: 'auto', footer: 'none', header: 'auto', svgViewBox: true,
    })
    let loaded = toolkit.loadData(data.xml)
    if (loaded && data.drums.includes(true) && data.drums.includes(false)) loaded = toolkit.loadData(limitKeys(toolkit.getMEI({}), data.drums))
    if (!loaded) throw new Error('악보를 그리지 못했습니다')
    self.postMessage({ id: data.id, value: toolkit.getPageCount() } satisfies Response)
  } catch (error) {
    self.postMessage({ id: data.id, error: error instanceof Error ? error.message : String(error) } satisfies Response)
  }
}
