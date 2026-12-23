import { useEffect, useRef } from 'react'
import { FiX } from 'react-icons/fi'
import { nameOf } from '../lib/paths'
import { useStore } from '../lib/store'
import { workspace } from '../state/workspace'
import { closeTerminal, fitTerminal, focusTerminal, openTerminal, terminals } from './sessions'

export function TerminalPane({ onClose }: { onClose: () => void }) {
  const tab = useStore(workspace, (state) => state.active)
  const view = useStore(terminals, (state) => state.views.get(tab))
  const host = useRef<HTMLDivElement>(null)
  // 다시 열면 새 요소를 붙인다.
  const alive = view !== undefined

  useEffect(() => {
    const element = host.current!
    const focused = element.closest('.terminal')!.contains(document.activeElement) || element.dataset.focused === 'true'
    element.replaceChildren(openTerminal(tab))
    fitTerminal(tab)
    if (focused) focusTerminal(tab)
    const observer = new ResizeObserver(() => fitTerminal(tab))
    observer.observe(element)
    return () => {
      // 요소를 떼면 초점이 사라지므로 다음 탭의 터미널에 물려준다.
      element.dataset.focused = String(element.contains(document.activeElement))
      observer.disconnect()
    }
  }, [tab, alive])

  return (
    <section className="terminal" aria-label="터미널">
      <header className="terminal__bar muted">
        <span>PowerShell</span>
        <span className="terminal__note" role="status">
          {view?.pending ? `명령이 끝나면 ${nameOf(view.pending)}(으)로 옮깁니다` : view?.running ? '실행 중' : ''}
        </span>
        <button type="button" className="icon-btn icon-btn--small" title="터미널 숨기기 (Ctrl+`)" aria-label="터미널 숨기기" onClick={onClose}><FiX /></button>
      </header>
      <div className="terminal__body">
        <div ref={host} className="terminal__host" />
        {view?.ended && (
          <div className="terminal__ended">
            <p>{view.ended}</p>
            <button type="button" className="btn btn--small" onClick={() => closeTerminal(tab)}>다시 열기</button>
          </div>
        )}
      </div>
    </section>
  )
}
