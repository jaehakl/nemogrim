/** Windows 경로 계산. 드라이브(`C:\`)와 네트워크 공유(`\\서버\공유`)가 최상위다. */
function split(path: string): { root: string; parts: string[] } {
  const share = /^\\\\[^\\]+\\[^\\]+/.exec(path)
  if (share) return { root: share[0], parts: path.slice(share[0].length).split('\\').filter(Boolean) }
  const [drive, ...parts] = path.split('\\').filter(Boolean)
  return { root: `${drive}\\`, parts }
}

const join = (root: string, parts: string[]) =>
  parts.length ? `${root.endsWith('\\') ? root : `${root}\\`}${parts.join('\\')}` : root

/** 최상위의 위는 빈 문자열(내 PC)이다. */
export function parentOf(path: string): string {
  const { root, parts } = split(path)
  return parts.length ? join(root, parts.slice(0, -1)) : ''
}

export function crumbs(path: string): { name: string; path: string }[] {
  if (!path) return []
  const { root, parts } = split(path)
  return [
    { name: root.replace(/^\\\\|\\$/g, ''), path: root },
    ...parts.map((name, index) => ({ name, path: join(root, parts.slice(0, index + 1)) })),
  ]
}

export const samePath = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** folder가 path 자신이거나 그 위에 있는가 */
export function contains(folder: string, path: string): boolean {
  const base = folder.toLowerCase().replace(/\\$/, '')
  const target = path.toLowerCase().replace(/\\$/, '')
  return target === base || target.startsWith(`${base}\\`)
}

export const nameOf = (path: string) => crumbs(path).at(-1)?.name ?? '내 PC'

/** from이 to로 옮겨졌을 때 path의 새 위치. 관계없으면 null */
export function rebase(path: string, from: string, to: string): string | null {
  return path && contains(from, path) ? to + path.slice(from.length) : null
}
