import { listen } from '@tauri-apps/api/event'
import { api } from '../lib/api'
import { nameOf, samePath } from '../lib/paths'
import { anyTerminalRunning, followTabs, terminals } from '../terminal/sessions'
import { dirtyDocs, documents, saveDoc } from './documents'
import { installDrops } from './drag'
import { refresh } from './explorer'
import { checkFavorites } from './favorites'
import { choose, toast } from './feedback'
import { noteChanged } from './files'
import { restoreTabs } from './tabs'
import { watchUsage } from './usage'
import { activeTab, workspace } from './workspace'

/** 앱을 끝내기 전에 저장하지 않은 파일과 실행 중인 명령을 확인한다. 계속 쓰기로 하면 false다. */
export async function confirmClose(): Promise<boolean> {
  const unsaved = dirtyDocs()
  if (unsaved.length) {
    const answer = await choose({
      title: '저장하지 않은 파일이 있습니다', items: unsaved.map((doc) => nameOf(doc.path)),
      choices: [{ value: 'discard', label: '저장 안 함', tone: 'danger' }, { value: 'save', label: '모두 저장', tone: 'primary' }],
    })
    if (!answer) return false
    if (answer === 'save') {
      for (const doc of unsaved) if (!(await saveDoc(doc.path))) return false
    }
  }
  if (anyTerminalRunning()) {
    const answer = await choose({
      title: '실행 중인 명령이 있습니다', body: '앱을 닫으면 터미널에서 실행 중인 명령도 끝납니다.',
      choices: [{ value: 'close', label: '끝내고 닫기', tone: 'danger' }],
    })
    if (!answer) return false
  }
  return true
}

export async function start(): Promise<void> {
  void listen<string>('dir-changed', ({ payload }) => {
    if (samePath(payload, activeTab().path)) void refresh()
    noteChanged([payload])
  })
  void listen('close-requested', () => void confirmClose().then((sure) => (sure ? api.closeWindow() : undefined)))
  void listen<string>('settings-failed', ({ payload }) => toast(payload, 'error'))
  installDrops()
  followTabs()
  watchUsage()

  let busy = false
  const check = () => {
    const next = dirtyDocs().length > 0 || anyTerminalRunning()
    if (next !== busy) void api.setBusy((busy = next))
  }
  documents.subscribe(check)
  terminals.subscribe(check)

  void api.places().then((places) => workspace.set({ places }))
  void checkFavorites()
  window.addEventListener('focus', () => void checkFavorites())
  await restoreTabs(await api.startPath().catch(() => null))
}
