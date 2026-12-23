import { useEffect, useRef } from 'react'
import { FiChevronDown, FiChevronUp, FiX } from 'react-icons/fi'

/** 문서 안 찾기 막대. 결과 계산은 뷰어가 한다. */
export function SearchBar({ query, onQuery, result, onNext, onPrevious, onClose, focus }: {
  query: string
  onQuery: (query: string) => void
  result: string
  onNext: () => void
  onPrevious: () => void
  onClose: () => void
  /** 바뀔 때마다 입력 칸으로 돌아간다. */
  focus: number
}) {
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { input.current?.select() }, [focus])
  return (
    <div className="search-bar" role="search">
      <input
        ref={input} className="field" type="text" value={query} placeholder="문서에서 찾기" aria-label="문서에서 찾기"
        onChange={(event) => onQuery(event.target.value)}
        onKeyDown={(event) => {
          // 한글을 조합하는 중의 Enter는 글자를 확정하는 것이다.
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Enter') (event.shiftKey ? onPrevious : onNext)()
          if (event.key === 'Escape') onClose()
        }}
      />
      <span className="search-bar__result" aria-live="polite">{result}</span>
      <button type="button" className="icon-btn icon-btn--small" title="이전 (Shift+F3)" aria-label="이전 결과" onClick={onPrevious}><FiChevronUp /></button>
      <button type="button" className="icon-btn icon-btn--small" title="다음 (F3)" aria-label="다음 결과" onClick={onNext}><FiChevronDown /></button>
      <button type="button" className="icon-btn icon-btn--small" title="닫기 (Esc)" aria-label="찾기 닫기" onClick={onClose}><FiX /></button>
    </div>
  )
}
