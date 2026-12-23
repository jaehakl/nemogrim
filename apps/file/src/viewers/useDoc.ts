import { useEffect } from 'react'
import { errorText, type TextFormat } from '../lib/api'
import { useStore } from '../lib/store'
import { documents, loadDoc, type Doc } from '../state/documents'
import type { ViewerProps } from './registry'

/** 텍스트 문서. 고치던 것이 있으면 그것을, 없으면 디스크의 내용을 준다. 파일이 바뀌면 다시 읽는다. */
export function useDoc({ file, onFail }: ViewerProps): Doc | undefined {
  useEffect(() => {
    let live = true
    loadDoc(file.path).catch((error) => live && onFail(errorText(error)))
    return () => {
      live = false
    }
  }, [file, onFail])
  return useStore(documents, (state) => state.docs.get(file.path.toLowerCase()))
}

const EOL = { lf: 'LF', crlf: 'CRLF', cr: 'CR', none: '', mixed: '줄바꿈 섞임' }
const formatName = ({ encoding, bom, eol }: TextFormat) => [`${encoding}${bom && encoding === 'UTF-8' ? ' BOM' : ''}`, EOL[eol]].filter(Boolean).join(' · ')
export const docStatus = (doc: Doc) => [formatName(doc.format), doc.locked].filter(Boolean).join(' · ')
