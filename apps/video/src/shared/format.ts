const pad2 = (value: number) => String(value).padStart(2, '0')

/** `1:02:03` 또는 `2:03` */
export function formatDuration(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—'
  const total = Math.floor(Math.max(0, value) / 1000)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  return hours ? `${hours}:${pad2(minutes)}:${pad2(total % 60)}` : `${minutes}:${pad2(total % 60)}`
}

/** `01:02.345` 또는 `1:01:02.345` */
export function formatTimestamp(value: number): string {
  const ms = Math.max(0, Math.round(value))
  const hours = Math.floor(ms / 3_600_000)
  const minutes = Math.floor((ms % 3_600_000) / 60_000)
  const seconds = Math.floor((ms % 60_000) / 1000)
  return `${hours ? `${hours}:` : ''}${pad2(minutes)}:${pad2(seconds)}.${String(ms % 1000).padStart(3, '0')}`
}

/** `90`, `1:30`, `1:02:03.5` 입력을 ms로. 잘못된 값은 null. */
export function parseTimestamp(value: string): number | null {
  const text = value.trim()
  if (!/^\d+(:\d{1,2}){0,2}([.,]\d{1,3})?$/.test(text)) return null
  const seconds = text.replace(',', '.').split(':').reduce((sum, part) => sum * 60 + Number(part), 0)
  return Math.round(seconds * 1000)
}

export function formatBytes(value: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let amount = value
  let unit = 0
  while (amount >= 1024 && unit < units.length - 1) {
    amount /= 1024
    unit += 1
  }
  return `${amount.toFixed(unit < 2 || amount >= 10 ? 0 : 1)} ${units[unit]}`
}

const dateFormat = new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit' })

export function formatDate(value: number | null): string {
  return value ? dateFormat.format(value) : '—'
}
