import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Saved, TextFile, TextFormat } from '../../src/lib/api'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('@tauri-apps/api/core', () => ({ invoke, Channel: class {} }))
const { dirtyDocs, documents, dropDocs, findDoc, isDirty, loadDoc, moveDocs, saveDoc, trackState } = await import('../../src/state/documents')
const { feedback } = await import('../../src/state/feedback')

const PATH = 'C:\\일\\메모.txt'
let disk: TextFile
let replies: Saved[]
let sent: { text: string; format: TextFormat; expected: string | null }[]

const file = (text: string, more: Partial<TextFile> = {}): TextFile =>
  ({ text, format: { encoding: 'UTF-8', bom: false, eol: 'crlf' }, truncated: false, lossy: false, readOnly: false, version: text, ...more })

function type(text: string, at = 0) {
  trackState(PATH, findDoc(PATH)!.state.update({ changes: { from: at, insert: text } }).state)
}
const content = () => findDoc(PATH)!.state.doc.toString()
const answer = (value: string | null) => vi.waitFor(() => {
  feedback.get().question!.resolve(value)
})

beforeEach(() => {
  documents.set({ docs: new Map() })
  disk = file('가\r\n나')
  replies = []
  sent = []
  invoke.mockImplementation((command: string, args: (typeof sent)[number]) => {
    if (command === 'read_text') return Promise.resolve(disk)
    if (command !== 'save_text') return Promise.resolve()
    sent.push(args)
    return Promise.resolve(replies.shift() ?? { status: 'saved', version: args.text, modified: 1 })
  })
})

describe('문서 편집', () => {
  it('고치고 저장하면 원래 형식과 읽은 버전을 함께 보낸다', async () => {
    await loadDoc(PATH)
    expect(content()).toBe('가\n나')
    type('새 ')
    expect(isDirty(PATH)).toBe(true)
    expect(await saveDoc(PATH)).toBe(true)
    expect(sent[0]).toMatchObject({ text: '새 가\n나', format: { eol: 'crlf' }, expected: '가\r\n나' })
    expect(isDirty(PATH)).toBe(false)
    // 고친 것을 되돌려 저장된 내용과 같아지면 저장할 것이 없다.
    type('x')
    trackState(PATH, findDoc(PATH)!.state.update({ changes: { from: 0, to: 1 } }).state)
    expect(dirtyDocs()).toEqual([])
  })

  it('저장하는 사이에 친 글자는 저장되지 않은 것으로 남는다', async () => {
    await loadDoc(PATH)
    type('1')
    const saving = saveDoc(PATH)
    await Promise.resolve()
    type('2')
    await saving
    expect([sent[0]!.text, content(), isDirty(PATH)]).toEqual(['1가\n나', '21가\n나', true])
  })

  it('밖에서 바뀌면, 고치지 않았을 때만 저절로 다시 읽는다', async () => {
    await loadDoc(PATH)
    disk = file('가\r\n다')
    await loadDoc(PATH)
    expect([content(), isDirty(PATH)]).toEqual(['가\n다', false])
    type('내 것 ')
    disk = file('남의 것')
    await loadDoc(PATH)
    expect([content(), findDoc(PATH)!.outdated]).toEqual(['내 것 가\n다', true])
  })

  it('충돌하면 고른 대로 한다', async () => {
    await loadDoc(PATH)
    type('내 것 ')
    replies = [{ status: 'conflict', missing: false }]
    const cancelled = saveDoc(PATH)
    await answer(null)
    expect([await cancelled, isDirty(PATH)]).toEqual([false, true])

    replies = [{ status: 'conflict', missing: false }]
    const forced = saveDoc(PATH)
    await answer('overwrite')
    expect([await forced, sent.at(-1)!.expected]).toEqual([true, null])

    type('또 ')
    disk = file('남의 것')
    replies = [{ status: 'conflict', missing: false }]
    const reloaded = saveDoc(PATH)
    await answer('reload')
    expect([await reloaded, content(), isDirty(PATH)]).toEqual([false, '남의 것', false])
  })

  it('쓸 수 없는 글자가 있으면 물어본 뒤 UTF-8로 저장한다', async () => {
    disk = file('가', { format: { encoding: 'CP949', bom: false, eol: 'none' } })
    await loadDoc(PATH)
    type('😀\n')
    replies = [{ status: 'unencodable', sample: '😀' }]
    const saving = saveDoc(PATH)
    await answer('utf8')
    expect(await saving).toBe(true)
    expect(sent.map(({ format }) => [format.encoding, format.eol])).toEqual([['CP949', 'crlf'], ['UTF-8', 'crlf']])
  })

  it('줄바꿈이 섞인 파일은 묻고, 읽기 전용은 저장하지 않는다', async () => {
    disk = file('가\r\n나\n', { format: { encoding: 'UTF-8', bom: false, eol: 'mixed' } })
    await loadDoc(PATH)
    type('x')
    const saving = saveDoc(PATH)
    await answer('lf')
    expect([await saving, sent[0]!.format.eol]).toEqual([true, 'lf'])
    documents.set({ docs: new Map() })
    disk = file('가', { readOnly: true })
    await loadDoc(PATH)
    expect([findDoc(PATH)!.locked, await saveDoc(PATH)]).toEqual(['읽기 전용 파일', false])
  })

  it('이름을 바꾸거나 폴더를 옮기면 고치던 내용이 따라가고, 지우면 사라진다', async () => {
    await loadDoc(PATH)
    type('고침 ')
    moveDocs('C:\\일', 'D:\\새')
    expect(findDoc('D:\\새\\메모.txt')).toMatchObject({ path: 'D:\\새\\메모.txt', dirty: true })
    expect(findDoc(PATH)).toBeUndefined()
    dropDocs(['D:\\새'])
    expect(dirtyDocs()).toEqual([])
  })
})
