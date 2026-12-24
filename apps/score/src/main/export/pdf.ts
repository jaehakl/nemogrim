import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { BrowserWindow } from 'electron'
import type { PdfOptions, PdfPage } from '@shared/types'

const escape = (text: string) => text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`)

/** 악보의 SVG를 한 쪽씩 A4에 담는다. 화면에 보이지 않는 창이 인쇄한다. */
export async function renderPdf(pages: PdfPage[], { landscape, title }: PdfOptions, folder: string): Promise<Buffer> {
  await mkdir(folder, { recursive: true })
  const file = join(folder, `${crypto.randomUUID()}.html`)
  const size = landscape ? 'width:297mm;height:210mm' : 'width:210mm;height:297mm'
  await writeFile(file, `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${escape(title)}</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:">
<style>@page{size:A4 ${landscape ? 'landscape' : 'portrait'};margin:0}body{margin:0}
.page{${size};overflow:hidden;break-after:page}.page:last-child{break-after:auto}.page>svg{display:block;width:100%;height:100%}</style>
</head><body>${pages.map((page) => `<div class="page">${page.svg}</div>`).join('')}</body></html>`)
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, javascript: false } })
  try {
    await window.loadFile(file)
    return await window.webContents.printToPDF({
      pageSize: 'A4', landscape, printBackground: true, preferCSSPageSize: true, margins: { top: 0, bottom: 0, left: 0, right: 0 },
    })
  } finally {
    window.destroy()
    await rm(file, { force: true })
  }
}
