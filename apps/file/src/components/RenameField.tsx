import { useRef } from 'react'

/** 제자리에서 이름을 고치는 칸. 취소하면 null을 준다. */
export function RenameField({ name, isDir, className = '', onFinish }: { name: string; isDir: boolean; className?: string; onFinish: (name: string | null) => void }) {
  const done = useRef(false)
  const finish = (value: string | null) => {
    if (done.current) return
    done.current = true
    onFinish(value)
  }
  return (
    <input
      className={`field ${className}`} type="text" defaultValue={name} autoFocus spellCheck={false} aria-label="새 이름"
      onFocus={(event) => {
        const dot = isDir ? -1 : name.lastIndexOf('.')
        event.target.setSelectionRange(0, dot > 0 ? dot : name.length)
      }}
      onPointerDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}
      onBlur={(event) => finish(event.target.value)}
      onKeyDown={(event) => {
        // 한글을 조합하는 중의 Enter는 글자를 확정하는 것이다.
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Enter') finish(event.currentTarget.value)
        if (event.key === 'Escape') finish(null)
      }}
    />
  )
}
