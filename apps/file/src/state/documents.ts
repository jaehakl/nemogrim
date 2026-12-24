import { EditorState, Text, type TransactionSpec } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { api, errorText, type TextFile, type TextFormat } from '../lib/api'
import { nameOf, rebase } from '../lib/paths'
import { createStore } from '../lib/store'
import { choose, toast, toastError } from './feedback'

/** 고친 내용과 실행 취소 기록은 다른 파일로 옮겨도 여기에 남는다. */
export interface Doc {
  path: string
  state: EditorState
  /** 디스크에 있는 내용 */
  saved: Text
  format: TextFormat
  version: string
  /** 고칠 수 없는 이유. 고칠 수 있으면 null */
  locked: string | null
  dirty: boolean
  /** 고치는 동안 다른 프로그램이 파일을 바꿨다. */
  outdated: boolean
}

const keyOf = (path: string) => path.toLowerCase()
export const documents = createStore<{ docs: ReadonlyMap<string, Doc> }>({ docs: new Map() })
/** 지금 화면에 보이는 편집기. 있으면 바꿀 때 이것을 거쳐야 한다. */
const views = new Map<string, EditorView>()
/** 고치지 않은 문서는 최근 것만 기억한다. */
const KEEP = 20

function put(doc: Doc): void {
  const docs = new Map(documents.get().docs)
  docs.delete(keyOf(doc.path))
  docs.set(keyOf(doc.path), doc)
  const clean = [...docs].filter(([key, item]) => !item.dirty && !views.has(key))
  for (const [key] of clean.slice(0, Math.max(0, clean.length - KEEP))) docs.delete(key)
  documents.set({ docs })
}

function patch(path: string, change: Partial<Doc>): void {
  const doc = findDoc(path)
  if (doc && Object.entries(change).some(([name, value]) => doc[name as keyof Doc] !== value)) {
    const docs = new Map(documents.get().docs)
    docs.set(keyOf(path), { ...doc, ...change })
    documents.set({ docs })
  }
}

export const findDoc = (path: string): Doc | undefined => documents.get().docs.get(keyOf(path))
export const dirtyDocs = (): Doc[] => [...documents.get().docs.values()].filter((doc) => doc.dirty)
export const isDirty = (path: string) => findDoc(path)?.dirty ?? false

function lockReason(file: TextFile): string | null {
  if (file.truncated) return '큰 파일이라 앞부분 4MB만 표시'
  if (file.lossy) return '해석하지 못한 글자가 있어 보기만 가능'
  return file.readOnly ? '읽기 전용 파일' : null
}

export const toText = (text: string) => Text.of(text.split(/\r\n?|\n/))

/** 달라진 부분만 바꿔 커서와 스크롤이 튀지 않게 한다. */
export function difference(from: Text, to: Text): TransactionSpec {
  const [before, after] = [from.toString(), to.toString()]
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1
  let end = 0
  while (end < Math.min(before.length, after.length) - start && before.at(-1 - end) === after.at(-1 - end)) end += 1
  return { changes: { from: start, to: before.length - end, insert: toText(after.slice(start, after.length - end)) } }
}

function replaceContent(doc: Doc, file: TextFile): void {
  const text = toText(file.text)
  const change = difference(doc.state.doc, text)
  const view = views.get(keyOf(doc.path))
  if (view) view.dispatch(change)
  const state = view ? view.state : doc.state.update(change).state
  put({ ...doc, state, saved: state.doc, format: file.format, version: file.version, locked: lockReason(file), dirty: false, outdated: false })
}

/** 디스크에서 읽는다. 고친 것이 있으면 덮어쓰지 않고, 밖에서 바뀌었다는 것만 알린다. */
export async function loadDoc(path: string): Promise<void> {
  const file = await api.readText(path)
  const doc = findDoc(path)
  if (!doc) {
    const saved = toText(file.text)
    put({ path, state: EditorState.create({ doc: saved }), saved, format: file.format, version: file.version, locked: lockReason(file), dirty: false, outdated: false })
  } else if (doc.version === file.version) patch(path, { locked: lockReason(file), outdated: false })
  else if (doc.dirty) patch(path, { outdated: true })
  else replaceContent(doc, file)
}

/** 고친 것을 버리고 디스크의 내용으로 되돌린다. */
export async function revertDoc(path: string): Promise<void> {
  try {
    const file = await api.readText(path)
    const doc = findDoc(path)
    if (doc) replaceContent(doc, file)
  } catch (error) {
    toastError(error)
  }
}

export function attachView(path: string, view: EditorView): () => void {
  views.set(keyOf(path), view)
  return () => {
    // 이름이 바뀌었을 수 있어 보고 있던 편집기로 찾는다.
    for (const [key, item] of views) if (item === view) views.delete(key)
  }
}

/** 편집기의 새 상태를 기억한다. */
export function trackState(path: string, state: EditorState): void {
  const doc = findDoc(path)
  if (doc) patch(path, { state, dirty: state.doc !== doc.saved && !state.doc.eq(doc.saved) })
}

/** 줄바꿈이 없던 파일에 줄이 생기면 Windows의 관례를 따른다. */
const WINDOWS_LINES = /(^[^.]+|\.(txt|bat|cmd|ps1|csv|tsv|ini|reg|log|inf))$/i
export const defaultEol = (path: string): 'crlf' | 'lf' => (WINDOWS_LINES.test(nameOf(path)) ? 'crlf' : 'lf')

async function formatFor(doc: Doc): Promise<TextFormat | null> {
  if (doc.format.eol === 'none') return { ...doc.format, eol: defaultEol(doc.path) }
  if (doc.format.eol !== 'mixed') return doc.format
  const answer = await choose({
    title: '줄바꿈 방식이 섞여 있는 파일입니다', body: `${nameOf(doc.path)}을(를) 저장하면 줄바꿈이 한 가지로 통일됩니다.`,
    choices: [{ value: 'lf', label: 'LF로 저장' }, { value: 'crlf', label: 'CRLF로 저장', tone: 'primary' }],
  })
  return answer ? { ...doc.format, eol: answer as 'lf' | 'crlf' } : null
}

const saving = new Set<string>()

/** 저장했으면 true. 취소했거나 실패하면 false. quiet면 잘 저장된 것은 알리지 않는다. */
export async function saveDoc(path: string, quiet = false): Promise<boolean> {
  const doc = findDoc(path)
  if (!doc || doc.locked) return false
  if (!doc.dirty && !doc.outdated) return true
  if (saving.has(keyOf(path))) return false
  saving.add(keyOf(path))
  try {
    let format = await formatFor(doc)
    if (!format) return false
    let expected: string | null = doc.version
    // 묻는 동안에도 고칠 수 있으므로 지금 내용을 저장한다.
    let content = findDoc(path)!.state.doc
    for (;;) {
      const result = await api.saveText(path, content.toString(), format, expected)
      if (result.status === 'saved') {
        const now = findDoc(path)
        // 저장하는 사이에 더 친 글자는 저장되지 않은 것으로 남는다.
        if (now) patch(path, { saved: content, format, version: result.version, dirty: !now.state.doc.eq(content), outdated: false })
        if (!quiet) toast('저장했습니다')
        return true
      }
      if (result.status === 'conflict') {
        const answer = await choose({
          title: result.missing ? '파일이 없어졌습니다' : '다른 프로그램이 이 파일을 바꿨습니다',
          body: result.missing ? `${nameOf(path)}을(를) 고친 내용으로 다시 만들까요?` : `${nameOf(path)}을(를) 덮어쓰면 그 변경이 사라집니다.`,
          choices: result.missing
            ? [{ value: 'overwrite', label: '다시 만들기', tone: 'primary' }]
            : [{ value: 'reload', label: '내 변경을 버리고 다시 불러오기' }, { value: 'overwrite', label: '덮어쓰기', tone: 'danger' }],
        })
        if (answer === 'reload') await revertDoc(path)
        if (answer !== 'overwrite') return false
        expected = null
      } else {
        const answer = await choose({
          title: `${format.encoding}로 저장할 수 없는 글자가 있습니다`, body: `${result.sample} 때문에 UTF-8로 바꿔 저장해야 합니다.`,
          choices: [{ value: 'utf8', label: 'UTF-8로 저장', tone: 'primary' }],
        })
        if (!answer) return false
        format = { ...format, encoding: 'UTF-8', bom: false }
      }
      content = findDoc(path)?.state.doc ?? content
    }
  } catch (error) {
    toastError(errorText(error))
    return false
  } finally {
    saving.delete(keyOf(path))
  }
}

/** 저절로 저장하고 있는 문서와 저장할 내용 */
const autoSaving = new Map<string, Text>()

/** 고친 내용을 기억하고 바로 저장한다. 그 전에 저장하지 않은 것이 있었으면 함께 저장되지 않게 고친 채로만 둔다. */
export async function applyAndSave(path: string, state: EditorState): Promise<void> {
  const doc = findDoc(path)
  if (!doc || doc.locked) return
  const key = keyOf(path)
  const busy = autoSaving.has(key)
  const clean = !doc.dirty || autoSaving.get(key) === doc.state.doc
  trackState(path, state)
  if (!clean) return
  autoSaving.set(key, state.doc)
  // 저장하는 사이에 또 고친 것은 먼저 시작한 쪽이 이어서 저장한다.
  if (busy) return
  try {
    while (findDoc(path)?.dirty && findDoc(path)!.state.doc === autoSaving.get(key)) if (!(await saveDoc(path, true))) return
  } finally {
    autoSaving.delete(key)
  }
}

/** 파일을 옮기거나 이름을 바꿨을 때 고치던 내용이 따라간다. */
export function moveDocs(from: string, to: string): void {
  const docs = new Map<string, Doc>()
  for (const [key, doc] of documents.get().docs) {
    const path = rebase(doc.path, from, to)
    const view = views.get(key)
    if (path && view) {
      views.delete(key)
      views.set(keyOf(path), view)
    }
    docs.set(path ? keyOf(path) : key, path ? { ...doc, path } : doc)
  }
  documents.set({ docs })
}

export function dropDocs(paths: string[]): void {
  const docs = [...documents.get().docs].filter(([, doc]) => !paths.some((path) => rebase(doc.path, path, path)))
  documents.set({ docs: new Map(docs) })
}
