import { FiX } from 'react-icons/fi'
import { useStore } from '../lib/store'
import { dismissToast, feedback, type Question } from '../state/feedback'
import { Modal } from './Modal'

function Dialog({ question }: { question: Question }) {
  return (
    <Modal label={question.title} onCancel={() => question.resolve(null)}>
      <h2>{question.title}</h2>
      {question.body && <p>{question.body}</p>}
      {question.items && <ul className="modal__items">{question.items.map((item, index) => <li key={index}>{item}</li>)}</ul>}
      <div className="button-row modal__buttons">
        <button type="button" className="btn" onClick={() => question.resolve(null)}>취소</button>
        {question.choices.map(({ value, label, tone }) => (
          // 되돌릴 수 없는 일은 Enter로 바로 실행되지 않게 취소에 초점을 둔다.
          <button key={value} type="button" autoFocus={tone === 'primary'} className={`btn${tone ? ` btn--${tone}` : ''}`} onClick={() => question.resolve(value)}>{label}</button>
        ))}
      </div>
    </Modal>
  )
}

/** 미리보기 위에는 네이티브 창이 올 수 있어 알림은 목록 쪽 아래에 띄운다. */
export function Feedback() {
  const { toasts, question } = useStore(feedback, (state) => state)
  return (
    <>
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast toast--${toast.tone}`}>
            <span>{toast.message}</span>
            <button type="button" className="icon-btn icon-btn--small" aria-label="알림 닫기" onClick={() => dismissToast(toast.id)}>
              <FiX />
            </button>
          </div>
        ))}
      </div>
      {question && <Dialog key={question.title + question.body} question={question} />}
    </>
  )
}
