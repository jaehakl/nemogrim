// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest'
import type { Saved } from '../../src/lib/api'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('@tauri-apps/api/core', () => ({ invoke, Channel: class {} }))
const { documents, findDoc, loadDoc, trackState } = await import('../../src/state/documents')
const { feedback } = await import('../../src/state/feedback')
const { applyReadingEdit, stepReadingEdit } = await import('../../src/viewers/readingEdits')

const PATH = 'C:\\일\\글.md'
let disk: { text: string; version: string; readOnly: boolean }
/** 저장 요청이 끝나는 때를 시험이 정한다. */
let hold: Promise<void> | null
let reply: Saved | null
let saved: string[]

const now = () => ({ text: findDoc(PATH)!.state.doc.toString(), dirty: findDoc(PATH)!.dirty })
const settled = (text: string, dirty = false) => vi.waitFor(() => expect(now()).toEqual({ text, dirty }))
const type = (text: string) => trackState(PATH, findDoc(PATH)!.state.update({ changes: { from: 0, insert: text } }).state)
const outside = async (text: string) => {
  disk = { ...disk, text, version: `밖-${text}` }
  await loadDoc(PATH)
}

beforeEach(async () => {
  invoke.mockClear()
  documents.set({ docs: new Map() })
  feedback.set({ toasts: [], question: null })
  ;[disk, hold, reply, saved] = [{ text: '가\n나', version: '1', readOnly: false }, null, null, []]
  invoke.mockImplementation(async (command: string, args: { text: string }) => {
    if (command === 'read_text') return { ...disk, format: { encoding: 'UTF-8', bom: false, eol: 'lf' }, truncated: false, lossy: false }
    if (command !== 'save_text') return
    await hold
    if (reply) return reply
    saved.push(args.text)
    disk = { ...disk, text: args.text, version: `저장-${saved.length}` }
    return { status: 'saved', version: disk.version, modified: 1 }
  })
  await loadDoc(PATH)
})

it('고치면 조용히 저장하고, 하나씩 되돌리고 다시 한다', async () => {
  applyReadingEdit(PATH, '가1\n나')
  await settled('가1\n나')
  applyReadingEdit(PATH, '가12\n나')
  await settled('가12\n나')
  expect(feedback.get().toasts).toEqual([])
  stepReadingEdit(PATH, 'undo')
  await settled('가1\n나')
  stepReadingEdit(PATH, 'undo')
  await settled('가\n나')
  stepReadingEdit(PATH, 'undo')
  stepReadingEdit(PATH, 'redo')
  await settled('가1\n나')
  expect(saved).toEqual(['가1\n나', '가12\n나', '가1\n나', '가\n나', '가1\n나'])
})

it('저장하는 사이에 또 고치면 이어서 저장한다', async () => {
  let release = () => {}
  hold = new Promise((done) => { release = done })
  applyReadingEdit(PATH, '가1\n나')
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('save_text', expect.objectContaining({ text: '가1\n나' })))
  applyReadingEdit(PATH, '가12\n나')
  release()
  await settled('가12\n나')
  expect(saved).toEqual(['가1\n나', '가12\n나'])
})

it('편집하다 만 내용이 있으면 저장하지 않는다', async () => {
  type('쓰는 중 ')
  applyReadingEdit(PATH, '쓰는 중 가1\n나')
  await Promise.resolve()
  expect(now()).toEqual({ text: '쓰는 중 가1\n나', dirty: true })
  expect(saved).toEqual([])
})

it('다른 프로그램이 고친 것까지 되돌리게 되면 저장하지 않는다', async () => {
  applyReadingEdit(PATH, '가1\n나')
  await settled('가1\n나')
  await outside('밖에서 고침')
  applyReadingEdit(PATH, '밖에서 고침!')
  await settled('밖에서 고침!')
  stepReadingEdit(PATH, 'undo')
  await settled('밖에서 고침')
  stepReadingEdit(PATH, 'undo')
  await settled('가1\n나', true)
  expect(disk.text).toBe('밖에서 고침')
})

it('저장하지 못하면 고친 채로 남고, 읽기 전용이면 고치지 않는다', async () => {
  reply = { status: 'conflict', missing: false } as Saved
  applyReadingEdit(PATH, '가1\n나')
  await vi.waitFor(() => expect(feedback.get().question).not.toBeNull())
  feedback.get().question!.resolve(null)
  await settled('가1\n나', true)
  documents.set({ docs: new Map() })
  disk.readOnly = true
  await loadDoc(PATH)
  applyReadingEdit(PATH, '가2')
  expect(now()).toEqual({ text: '가\n나', dirty: false })
})
