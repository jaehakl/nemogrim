// 빌드한 Electron 앱을 독립 실행되는 폴더로 묶어 releases/<이름>에 놓고, 그것을 여는 바로가기를 만든다.
// 앱 폴더에서 `node ../../scripts/release-electron.mjs music`처럼 실행한다.
import { execFileSync } from 'node:child_process'
import { cp, mkdir, open, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, delimiter, dirname, join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { Data, NtExecutable, NtExecutableResource, Resource } from 'resedit'

const APPS = {
  music: { title: 'Nemogrim Music' },
  video: { title: 'Nemogrim Video', ffmpeg: true },
  score: { title: 'Nemogrim Score', ffmpeg: true },
}
const IN_USE = ['EBUSY', 'EPERM', 'EACCES']

const name = process.argv[2]
if (!Object.hasOwn(APPS, name)) throw new Error(`Usage: release-electron.mjs ${Object.keys(APPS).join('|')}`)
const { title, ffmpeg } = APPS[name]
const root = resolve(import.meta.dirname, '..')
const source = join(root, 'apps', name)
const target = join(root, 'releases', name)
const staging = join(root, 'releases', `.${name}-new`)
const previous = join(root, 'releases', `.${name}-old`)
const executable = `nemogrim-${name}.exe`

/** 사용자가 고칠 수 있는 문제. 스택 없이 안내만 보여 준다. */
class Problem extends Error {}

const remove = (path) => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })

/** 백신이 새 파일을 잠깐 잡고 있을 수 있어 조금 기다리며 다시 시도한다. */
async function move(from, to) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await rename(from, to)
    } catch (error) {
      if (!IN_USE.includes(error.code) || attempt === 5) throw error
      await wait(300)
    }
  }
}

/** 탐색기와 작업 관리자에 Electron 대신 앱의 아이콘과 이름이 보이게 한다. */
async function brand(file, version) {
  const program = NtExecutable.from(await readFile(file), { ignoreCert: true })
  const resources = NtExecutableResource.from(program)
  const icon = Data.IconFile.from(await readFile(join(source, 'icons/icon.ico')))
  const [group] = Resource.IconGroupEntry.fromEntries(resources.entries)
  Resource.IconGroupEntry.replaceIconsForResource(resources.entries, group.id, group.lang, icon.icons.map((item) => item.data))
  const [info] = Resource.VersionInfo.fromEntries(resources.entries)
  const [language] = info.getAllLanguagesForStringValues()
  const [major, minor, patch] = version.split('.').map(Number)
  info.setFileVersion(major, minor, patch, 0, language.lang)
  info.setProductVersion(major, minor, patch, 0, language.lang)
  info.setStringValues(language, {
    ProductName: title, FileDescription: title, InternalName: title, OriginalFilename: executable, CompanyName: 'Nemogrim',
  })
  info.outputToResourceEntries(resources.entries)
  resources.outputResource(program)
  await writeFile(file, Buffer.from(program.generate()))
}

async function assemble() {
  const electron = createRequire(join(source, 'package.json'))('electron')
  await cp(dirname(electron), staging, { recursive: true })
  await rm(join(staging, 'resources/default_app.asar'), { force: true })
  // 이름이 electron.exe가 아니어야 app.isPackaged가 true가 된다.
  await move(join(staging, basename(electron)), join(staging, executable))
  const app = join(staging, 'resources/app')
  await cp(join(source, 'out'), join(app, 'out'), { recursive: true })
  const { version, type, main, ...rest } = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'))
  await writeFile(join(app, 'package.json'), `${JSON.stringify({ name: rest.name, version, type, main }, null, 2)}\n`)
  await brand(join(staging, executable), version)
}

async function addFfmpeg() {
  const directory = join(staging, 'resources/ffmpeg')
  await mkdir(directory)
  const places = process.env.NEMOGRIM_FFMPEG_DIR
    ? [process.env.NEMOGRIM_FFMPEG_DIR]
    : (process.env.PATH ?? '').split(delimiter).map((path) => path.replaceAll('"', '')).filter(Boolean)
  for (const tool of ['ffmpeg.exe', 'ffprobe.exe']) {
    const found = places.map((path) => join(path, tool)).find(existsSync)
    if (!found) throw new Problem(`${tool} was not found. Install FFmpeg and add it to PATH.`)
    const original = await realpath(found)
    const copy = join(directory, tool)
    await cp(original, copy)
    // 다른 파일이 있어야 도는 빌드는 다른 PC에서 실패하므로 복사본만으로 실행해 본다.
    try {
      const { SystemRoot } = process.env
      execFileSync(copy, ['-version'], { stdio: 'ignore', cwd: directory, env: { SystemRoot, PATH: join(SystemRoot, 'System32') } })
    } catch {
      throw new Problem(`${original}\ndoes not run on its own. Use a static FFmpeg build, or set NEMOGRIM_FFMPEG_DIR to one.`)
    }
    if (tool !== 'ffmpeg.exe') continue
    for (const place of [dirname(original), dirname(dirname(original))]) {
      for (const file of await readdir(place)) {
        if (/^(licen[sc]e|copying|readme)(\.(txt|md))?$/i.test(file)) await cp(join(place, file), join(directory, file))
      }
    }
  }
}

/** 켜져 있는 앱은 이 파일을 쓰기 잠금으로 잡고 있다. 읽기는 되므로 복사만으로는 알 수 없다. */
async function isRunning(data) {
  try {
    await (await open(join(data, 'electron/lockfile'), 'r+')).close()
    return false
  } catch (error) {
    if (error.code === 'ENOENT') return false
    if (IN_USE.includes(error.code)) return true
    throw error
  }
}

/** 배포본은 저장소 밖에 데이터를 둔다. 저장소에서 쓰던 데이터가 있으면 처음 한 번 복사하고 원본은 남긴다. */
async function copyData() {
  const from = join(source, 'data')
  const to = join(process.env.LOCALAPPDATA, title)
  if (existsSync(to) || !existsSync(from)) return
  const inUse = new Problem(`${from}\nis in use. Close ${title} and run this again.`)
  if (await isRunning(from)) throw inUse
  const partial = `${to}.partial`
  await remove(partial)
  try {
    // 반만 복사된 데이터를 앱이 쓰지 않도록 끝난 뒤에 이름을 붙인다.
    await cp(from, partial, { recursive: true })
    await move(partial, to)
  } catch (error) {
    await remove(partial)
    if (IN_USE.includes(error.code)) throw inUse
    throw error
  }
  console.log(`Copied data to ${to}`)
}

async function replace() {
  if (existsSync(target)) {
    await remove(previous)
    try {
      await move(target, previous)
    } catch (error) {
      if (IN_USE.includes(error.code)) throw new Problem(`${target}\nis in use. Close ${title} and run this again.`)
      throw error
    }
  }
  try {
    await move(staging, target)
  } catch (error) {
    if (existsSync(previous)) await move(previous, target)
    throw error
  }
  await remove(previous)
  console.log(`Released ${join(target, executable)}`)
}

function createShortcut() {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    '$link = (New-Object -ComObject WScript.Shell).CreateShortcut($env:NEMOGRIM_LINK)',
    '$link.TargetPath = $env:NEMOGRIM_TARGET',
    "$link.Arguments = ''",
    '$link.WorkingDirectory = Split-Path $env:NEMOGRIM_TARGET',
    '$link.Description = $env:NEMOGRIM_TITLE',
    '$link.Save()',
  ].join('; ')
  execFileSync('powershell', ['-NoProfile', '-Command', script], {
    stdio: 'inherit',
    env: {
      ...process.env, NEMOGRIM_LINK: join(root, `${title}.lnk`), NEMOGRIM_TARGET: join(target, executable), NEMOGRIM_TITLE: title,
    },
  })
}

try {
  if (process.platform !== 'win32') throw new Problem('Releases can only be built on Windows.')
  await remove(staging)
  await assemble()
  if (ffmpeg) await addFfmpeg()
  await copyData()
  await replace()
  createShortcut()
} catch (error) {
  await remove(staging)
  if (!(error instanceof Problem)) throw error
  console.error(`\n${error.message}`)
  process.exitCode = 1
}
