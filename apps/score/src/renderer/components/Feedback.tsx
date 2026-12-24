import { FiX } from 'react-icons/fi'
import { useStore } from '../lib/store'
import { dismissToast, feedback } from '../state/feedback'
import { Modal } from './Modal'

export function Feedback() {
  const toasts = useStore(feedback, (state) => state.toasts)
  const confirm = useStore(feedback, (state) => state.confirm)
  return (
    <>
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast toast--${toast.tone}`}>
            <span>{toast.message}</span>
            {toast.action && (
              <button type="button" className="toast__action" onClick={() => {
                toast.action!.run()
                dismissToast(toast.id)
              }}>{toast.action.label}</button>
            )}
            <button type="button" className="icon-btn icon-btn--small" aria-label="알림 닫기" onClick={() => dismissToast(toast.id)}>
              <FiX />
            </button>
          </div>
        ))}
      </div>
      {confirm && (
        <Modal title={confirm.title} onClose={() => confirm.resolve(false)}>
          {confirm.body && <p className="modal__text">{confirm.body}</p>}
          <footer className="modal__footer">
            <button type="button" className="btn" onClick={() => confirm.resolve(false)}>취소</button>
            <button
              type="button" autoFocus
              className={`btn ${confirm.danger ? 'btn--danger' : 'btn--primary'}`}
              onClick={() => confirm.resolve(true)}
            >{confirm.confirmLabel}</button>
          </footer>
        </Modal>
      )}
    </>
  )
}
