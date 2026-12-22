// 빌드된 앱을 터미널 없이 여는 바로가기를 저장소 루트에 만든다. `electron scripts/shortcut.mjs`로 실행한다.
import { resolve } from 'node:path'
import process from 'node:process'
import { app, shell } from 'electron'

const appDirectory = resolve(import.meta.dirname, '..')
const shortcut = resolve(appDirectory, '../../Nemogrim Music.lnk')

let created = true
if (process.platform === 'win32') {
  created = shell.writeShortcutLink(shortcut, 'create', {
    target: process.execPath,
    args: `"${appDirectory}"`,
    cwd: appDirectory,
    description: 'Nemogrim Music',
  })
  if (!created) process.stderr.write(`바로가기를 만들지 못했습니다: ${shortcut}\n`)
}
app.exit(created ? 0 : 1)
