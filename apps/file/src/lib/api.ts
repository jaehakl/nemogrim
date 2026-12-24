import { Channel, invoke } from '@tauri-apps/api/core'

export interface Entry {
  name: string
  path: string
  isDir: boolean
  size: number
  modified: number
  hidden: boolean
}

export interface Place {
  name: string
  path: string
  kind: 'folder' | 'drive'
}

export type Kind = 'folder' | 'empty' | 'pdf' | 'image' | 'zip' | 'ole' | 'text' | 'binary' | 'cloud'

export interface FileInfo {
  path: string
  name: string
  ext: string
  kind: Kind
  size: number
  modified: number
  /** 인터넷에서 받은 파일이라는 Windows의 표시가 있다. */
  internet: boolean
  /** Windows에 등록된 미리보기 처리기가 있다. */
  handler: boolean
  token: string
}

/** 저장할 때 지켜야 할 원래 형식 */
export interface TextFormat {
  encoding: string
  bom: boolean
  eol: 'lf' | 'crlf' | 'cr' | 'none' | 'mixed'
}

export interface TextFile {
  text: string
  format: TextFormat
  truncated: boolean
  lossy: boolean
  readOnly: boolean
  /** 내용이 바뀌면 달라지는 값 */
  version: string
}

export type Saved =
  | { status: 'saved'; version: string; modified: number }
  | { status: 'conflict'; missing: boolean }
  | { status: 'unencodable'; sample: string }

export type Task =
  | { kind: 'transfer'; paths: string[]; folder: string; moving: boolean }
  | { kind: 'rename'; path: string; name: string }
  | { kind: 'delete'; paths: string[]; permanent: boolean }
  | { kind: 'newFolder' | 'newFile'; folder: string }

export interface Outcome {
  created: string[]
  /** 옮겼거나 이름을 바꾼 항목의 전과 후 */
  moved: [string, string][]
  removed: string[]
  aborted: boolean
}

/** 설정을 저장하는 폴더. value는 설정 파일에 적힌 그대로다. */
export interface Location { folder: string; value: string; standard: string; fallback: boolean; fixed: string | null }

export type DropMode = 'auto' | 'copy' | 'move'
/** 끄는 동안 커서 아래에 놓으면 할 일 */
export type Spot = { kind: 'folder'; path: string } | { kind: 'pin' }
export type DragEvent =
  | { phase: 'enter'; paths: string[]; folders: boolean }
  | { phase: 'over'; x: number; y: number }
  | { phase: 'leave' }
  | { phase: 'drop'; x: number; y: number; paths: string[]; mode: DropMode }

export interface HwpRun { text: string; x: number; y: number; w: number; h: number }
export interface HwpRect { page: number; x: number; y: number; w: number; h: number }
export interface Rect { x: number; y: number; w: number; h: number }

export interface UsageTotal { size: number; files: number; folders: number; newest: number; unreadable: number; cloud: number }
/** 작아서 따로 적지 않은 것들 */
export interface UsageRest { count: number; size: number; newest: number }
export interface UsageItem { name: string; path: string; isDir: boolean; size: number; files: number; newest: number; children: UsageItem[]; rest: UsageRest }
export interface UsageReport { path: string; total: UsageTotal; at: number; stale: boolean; items: UsageItem[]; rest: UsageRest }
/** drive는 드라이브의 [전체, 남음]. auto면 고르기만 해도 계산한다. */
export interface UsagePlace { drive: [number, number] | null; auto: boolean }

export type Opened = { action: 'navigate'; path: string } | { action: 'launched' }

export const api = {
  places: () => invoke<Place[]>('places'),
  startPath: () => invoke<{ folder: string; select: string | null } | null>('start_path'),
  listDir: (path: string) => invoke<Entry[]>('list_dir', { path }),
  watchDir: (path: string | null) => invoke<void>('watch_dir', { path }),
  openEntry: (path: string) => invoke<Opened>('open_entry', { path }),
  usagePlace: (path: string) => invoke<UsagePlace>('usage_place', { path }),
  /** 다른 계산을 시켰거나 그만두면 null이다. */
  usageMeasure: (path: string, onProgress: (progress: [size: number, files: number]) => void) =>
    invoke<UsageReport | null>('usage_measure', { path, progress: new Channel(onProgress) }),
  usageCancel: () => invoke<void>('usage_cancel'),
  usageReport: (path: string) => invoke<UsageReport | null>('usage_report', { path }),
  usageKnown: (path: string) => invoke<{ total: UsageTotal | null; children: [name: string, size: number][] } | null>('usage_known', { path }),
  /** 이 경로들의 안이 바뀌었다. */
  usageTouch: (paths: string[]) => invoke<void>('usage_touch', { paths }),
  describe: (path: string, download = false) => invoke<FileInfo>('describe', { path, download }),
  readText: (path: string) => invoke<TextFile>('read_text', { path }),
  hwpOpen: (path: string) => invoke<{ doc: number; pages: [number, number][] }>('hwp_open', { path }),
  hwpText: (doc: number, page: number) => invoke<HwpRun[]>('hwp_text', { doc, page }),
  hwpSearch: (doc: number, query: string) => invoke<{ matches: HwpRect[][]; truncated: boolean }>('hwp_search', { doc, query }),
  nativeShow: (path: string, rect: Rect) => invoke<number>('native_show', { path, rect }),
  nativeRect: (rect: Rect) => invoke<void>('native_rect', { rect }),
  nativeVisible: (on: boolean) => invoke<void>('native_visible', { on }),
  nativeHide: () => invoke<void>('native_hide'),
  saveText: (path: string, text: string, format: TextFormat, expected: string | null) =>
    invoke<Saved>('save_text', { path, text, format, expected }),
  setBusy: (on: boolean) => invoke<void>('set_busy', { on }),
  closeWindow: () => invoke<void>('close_window'),
  /** 앱을 닫았다가 다시 켠다. */
  restart: () => invoke<void>('restart'),
  settings: () => invoke<Record<string, unknown>>('settings'),
  setSetting: (key: string, value: unknown) => invoke<void>('set_setting', { key, value }),
  dataLocation: () => invoke<Location>('data_location'),
  checkLocation: (value: string) => invoke<{ folder: string; same: boolean; used: boolean }>('check_location', { value }),
  moveLocation: (value: string, keep: boolean) => invoke<void>('move_location', { value, keep }),
  pickFolder: (start: string) => invoke<string | null>('pick_folder', { start }),
  hasPowershell7: () => invoke<boolean>('has_powershell_7'),
  exist: (paths: string[]) => invoke<boolean[]>('exist', { paths }),
  runTask: (task: Task) => invoke<Outcome>('run_task', { task }),
  undoTask: () => invoke<[string, Outcome] | null>('undo_task'),
  clipboardPut: (paths: string[], cut: boolean) => invoke<void>('clipboard_put', { paths, cut }),
  clipboardHasFiles: () => invoke<boolean>('clipboard_has_files'),
  clipboardPaste: (folder: string) => invoke<Outcome>('clipboard_paste', { folder }),
  /** x, y는 창 안쪽 기준의 물리 픽셀이다. 앱이 할 일을 고르면 그 이름이 온다. */
  showMenu: (paths: string[], x: number, y: number, extra: { id: string; label: string }[]) =>
    invoke<string | null>('show_menu', { paths, x, y, extra }),
  showProperties: (path: string) => invoke<void>('show_properties', { path }),
  acceptDrops: () => invoke<void>('accept_drops'),
  dragHover: (spot: Spot | null) => invoke<void>('drag_hover', { spot }),
  startDrag: (paths: string[]) => invoke<void>('start_drag', { paths }),
  dropFiles: (paths: string[], folder: string, mode: DropMode) => invoke<Outcome>('drop_files', { paths, folder, mode }),
  terminalOpen: (folder: string | null, cols: number, rows: number, onOutput: (bytes: Uint8Array | null) => void) => {
    const output = new Channel<ArrayBuffer | null>((data) => onOutput(data && new Uint8Array(data)))
    return invoke<{ id: number; key: string }>('terminal_open', { folder, cols, rows, output })
  },
  terminalWrite: (id: number, text: string) => invoke<void>('terminal_write', { id, text }),
  terminalGo: (id: number, folder: string) => invoke<void>('terminal_go', { id, folder }),
  terminalResize: (id: number, cols: number, rows: number) => invoke<void>('terminal_resize', { id, cols, rows }),
  terminalDrawn: (id: number, bytes: number) => invoke<void>('terminal_drawn', { id, bytes }),
  terminalClose: (id: number) => invoke<void>('terminal_close', { id }),
}

const BASE = 'http://nfile.localhost'
/** 수정 시각을 붙여, 다시 저장한 파일이 캐시에서 나오지 않게 한다. */
export const fileUrl = (file: Pick<FileInfo, 'token' | 'modified'>) => `${BASE}/file/${file.token}?v=${file.modified}`
export const hwpPageUrl = (doc: number, page: number) => `${BASE}/hwp/${doc}/${page}`

/** 자기 아이콘을 가진 형식만 파일을 직접 읽고, 나머지는 확장자별로 한 번만 받는다. */
const OWN_ICON = /\.(exe|lnk|ico|url|msc|cpl|scr|appref-ms)$/i
export function iconUrl(entry: Pick<Entry, 'name' | 'path' | 'isDir'>): string {
  if (entry.isDir) return `${BASE}/icon/folder/x`
  if (OWN_ICON.test(entry.name)) return `${BASE}/icon/real/${encodeURIComponent(entry.path)}`
  const dot = entry.name.lastIndexOf('.')
  return `${BASE}/icon/type/${encodeURIComponent(dot < 0 ? 'x' : `x${entry.name.slice(dot).toLowerCase()}`)}`
}
export const placeIconUrl = (path: string) => `${BASE}/icon/real/${encodeURIComponent(path)}`

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))
