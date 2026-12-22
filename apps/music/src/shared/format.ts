const pad2 = (value: number) => String(value).padStart(2, '0')

/** `1:02:03` 또는 `2:03` */
export function formatDuration(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—'
  const total = Math.floor(Math.max(0, value) / 1000)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  return hours ? `${hours}:${pad2(minutes)}:${pad2(total % 60)}` : `${minutes}:${pad2(total % 60)}`
}

/** `3:15`, `1:02:03`을 ms로. 시간 표기가 아니면 null. */
export function parseDuration(value: string): number | null {
  if (!/^\d+(:\d{2}){1,2}$/.test(value.trim())) return null
  return value.trim().split(':').reduce((sum, part) => sum * 60 + Number(part), 0) * 1000
}

/** `3시간 12분`, `12분`, `40초` */
export function formatSpan(value: number): string {
  const seconds = Math.round(value / 1000)
  if (seconds < 60) return `${seconds}초`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes}분`
  return minutes % 60 ? `${Math.floor(minutes / 60).toLocaleString('ko-KR')}시간 ${minutes % 60}분` : `${(minutes / 60).toLocaleString('ko-KR')}시간`
}

const dateFormat = new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit' })

export const formatDate = (value: number | null) => (value ? dateFormat.format(value) : '—')

export const formatPercent = (value: number | null) => (value === null ? '—' : `${Math.round(value * 100)}%`)
