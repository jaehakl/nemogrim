import { api, type UsageReport } from '../lib/api'
import { contains } from '../lib/paths'
import { createStore } from '../lib/store'
import { toastError } from './feedback'
import { activeTab, workspace } from './workspace'

interface Job {
  path: string
  size: number
  files: number
  /** 사용자가 시킨 것이면 다른 파일을 골라도 계속한다. */
  asked: boolean
}

export const usage = createStore<{
  /** 계산해 둔 폴더의 크기. 소문자 경로로 찾는다. */
  sizes: ReadonlyMap<string, number>
  job: Job | null
  /** 분석해 달라고 한 폴더. 화면이 뜨면 바로 계산한다. */
  wanted: string | null
  /** 계산이 끝날 때마다 늘어난다. */
  version: number
}>({ sizes: new Map(), job: null, wanted: null, version: 0 })

const keyOf = (path: string) => path.toLowerCase()
export const sizeOf = (path: string, sizes = usage.get().sizes) => sizes.get(keyOf(path))

/** 이미 계산해 둔 것에서 이 폴더와 바로 아래 폴더들의 크기를 받는다. */
export async function learn(folder: string): Promise<void> {
  if (!folder) return
  const known = await api.usageKnown(folder).catch(() => null)
  if (!known) return
  const sizes = new Map(usage.get().sizes)
  const base = folder.endsWith('\\') ? folder : `${folder}\\`
  if (known.total) sizes.set(keyOf(folder), known.total.size)
  for (const [name, size] of known.children) sizes.set(keyOf(base + name), size)
  usage.set({ sizes })
}

export async function measure(path: string, asked: boolean): Promise<UsageReport | null> {
  const job: Job = { path, size: 0, files: 0, asked }
  usage.set({ job, wanted: null })
  let latest = job
  const mine = () => usage.get().job === latest
  try {
    const report = await api.usageMeasure(path, ([size, files]) => {
      if (mine()) usage.set({ job: (latest = { ...job, size, files }) })
    })
    if (report) {
      await Promise.all([learn(path), learn(activeTab().path)])
      usage.set(({ version }) => ({ version: version + 1 }))
    }
    return report
  } catch (error) {
    if (asked && mine()) toastError(error)
    return null
  } finally {
    if (mine()) usage.set({ job: null })
  }
}

export function stopMeasuring(): void {
  if (!usage.get().job) return
  usage.set({ job: null })
  void api.usageCancel().catch(() => undefined)
}

/** 폴더를 옮길 때마다 아는 크기를 채운다. 상관없는 곳으로 떠났으면 시킨 계산도 그만둔다. */
export function watchUsage(): () => void {
  let seen = ''
  return workspace.subscribe(() => {
    const { path } = activeTab()
    if (path === seen) return
    seen = path
    const { job } = usage.get()
    if (job && !contains(job.path, path)) stopMeasuring()
    void learn(path)
  })
}
