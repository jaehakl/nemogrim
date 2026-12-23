import { lazy, type ComponentType, type LazyExoticComponent } from 'react'
import type { FileInfo } from '../lib/api'

export interface ViewerProps {
  file: FileInfo
  /** 이 뷰어로는 열 수 없을 때 부른다. 다음 후보로 넘어간다. */
  onFail: (reason: string) => void
}

export type Capability = 'view' | 'search' | 'edit'

export interface Viewer {
  id: string
  label: string
  can: Capability[]
  /** 0이면 맞지 않음. 클수록 먼저 쓴다. */
  score: (file: FileInfo) => number
  component: LazyExoticComponent<ComponentType<ViewerProps>>
}

const oneOf = (list: string) => {
  const extensions = new Set(list.split(' '))
  return (file: FileInfo) => extensions.has(file.ext)
}

const isHwp = oneOf('hwp hwpx hwt hml')
const isImage = oneOf('png apng jpg jpeg jfif gif webp avif bmp ico svg')
const isMedia = oneOf('mp4 m4v webm mkv mov mp3 m4a aac wav ogg oga opus flac')
const isMarkdown = oneOf('md markdown mdown mkd')
/** 비어 있어 내용으로는 알 수 없는 파일 중 글을 쓰는 형식. 새로 만든 파일을 바로 고칠 수 있게 한다. */
const isWritten = oneOf(' txt md markdown mdown mkd csv tsv log json jsonc yaml yml toml ini cfg conf env xml html htm css scss less js mjs cjs ts mts cts jsx tsx vue svelte py rb php java kt kts go rs c h cc cpp hpp cs swift lua r jl sql sh bash bat cmd ps1 psm1 gitignore gitattributes editorconfig tex srt smi')
const isBlankText = (file: FileInfo) => file.kind === 'empty' && isWritten(file)
/** 내용이 텍스트가 아닌데 확장자만 문서인 파일을 걸러 낸다. */
const readable = (file: FileInfo) => file.kind === 'text' || isBlankText(file)
const opaque = (file: FileInfo) => file.kind === 'binary' || file.kind === 'zip' || file.kind === 'ole'

/** 새 형식을 지원하려면 여기에 뷰어 하나를 더한다. 확장자보다 실제 내용을 우선한다. */
export const VIEWERS: Viewer[] = [
  {
    id: 'image', label: '이미지', can: ['view'],
    score: (file) => (file.kind === 'image' ? 100 : isImage(file) && file.kind !== 'pdf' ? 90 : 0),
    component: lazy(() => import('./ImageViewer')),
  },
  {
    id: 'pdf', label: 'PDF', can: ['view', 'search'],
    score: (file) => (file.kind === 'pdf' ? 100 : 0),
    component: lazy(() => import('./PdfViewer')),
  },
  {
    id: 'hwp', label: '한글 문서', can: ['view', 'search'],
    score: (file) => (isHwp(file) && (opaque(file) || readable(file)) ? 80 : 0),
    component: lazy(() => import('./HwpViewer')),
  },
  {
    id: 'media', label: '영상·음성', can: ['view'],
    score: (file) => (isMedia(file) && !readable(file) ? 80 : 0),
    component: lazy(() => import('./MediaViewer')),
  },
  {
    id: 'markdown', label: '마크다운', can: ['view', 'search', 'edit'],
    score: (file) => (isMarkdown(file) && readable(file) ? 80 : 0),
    component: lazy(() => import('./MarkdownViewer')),
  },
  {
    id: 'text', label: '텍스트', can: ['view', 'search', 'edit'],
    score: (file) => (readable(file) ? 60 : 0),
    component: lazy(() => import('./TextViewer')),
  },
  {
    // Office 등 설치된 프로그램의 미리보기. 한컴 처리기는 첫 쪽 그림만 보여줘서 쓰지 않는다.
    id: 'native', label: '설치된 프로그램', can: ['view'],
    score: (file) => (file.handler && !isHwp(file) ? (opaque(file) ? 70 : 20) : 0),
    component: lazy(() => import('./NativeViewer')),
  },
]

/** 이 파일을 보여줄 수 있는 뷰어를 좋은 순서로 고른다. */
export function candidates(file: FileInfo): Viewer[] {
  if (file.kind === 'folder' || file.kind === 'cloud' || (file.kind === 'empty' && !isBlankText(file))) return []
  return VIEWERS.map((viewer) => ({ viewer, score: viewer.score(file) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ viewer }) => viewer)
}
