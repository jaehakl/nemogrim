// PDF.js가 실행 중에 읽는 글자표와 글꼴을 public으로 복사한다. 한글 글꼴이 들어 있지 않은 PDF에 필요하다.
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createRequire } from 'node:module'

const source = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))
const target = resolve(import.meta.dirname, '../public/pdfjs')
const { version } = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'))
const stamp = join(target, 'version.txt')

if (!existsSync(stamp) || readFileSync(stamp, 'utf8') !== version) {
  mkdirSync(target, { recursive: true })
  for (const folder of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
    cpSync(join(source, folder), join(target, folder), { recursive: true, force: true })
  }
  writeFileSync(stamp, version)
}
