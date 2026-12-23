// 빌드한 앱을 저장소 루트의 releases/file에 놓고, 그것을 여는 바로가기를 만든다.
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import console from 'node:console'
import process from 'node:process'

const built = resolve(import.meta.dirname, '../src-tauri/target/release/nemogrim-file.exe')
const root = resolve(import.meta.dirname, '../../..')
const target = resolve(root, 'releases/file/nemogrim-file.exe')

mkdirSync(dirname(target), { recursive: true })
try {
  copyFileSync(built, target)
} catch (error) {
  if (!['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) throw error
  console.error(`\n${target}\nis in use. Close Nemogrim File and run this again.`)
  process.exit(1)
}
console.log(`Released ${target}`)

const script = [
  "$ErrorActionPreference = 'Stop'",
  '$link = (New-Object -ComObject WScript.Shell).CreateShortcut($env:NEMOGRIM_LINK)',
  '$link.TargetPath = $env:NEMOGRIM_TARGET',
  '$link.WorkingDirectory = Split-Path $env:NEMOGRIM_TARGET',
  "$link.Description = 'Nemogrim File'",
  '$link.Save()',
].join('; ')
execFileSync('powershell', ['-NoProfile', '-Command', script], {
  stdio: 'inherit', env: { ...process.env, NEMOGRIM_LINK: resolve(root, 'Nemogrim File.lnk'), NEMOGRIM_TARGET: target },
})
