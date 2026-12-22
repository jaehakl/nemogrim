import { errorText } from '../lib/api'
import { createStore } from '../lib/store'

export interface Toast {
  id: number
  message: string
  tone: 'info' | 'error'
  action?: { label: string; run: () => void }
}

export interface ConfirmRequest {
  title: string
  body?: string
  confirmLabel: string
  danger?: boolean
  resolve: (ok: boolean) => void
}

export const feedback = createStore<{ toasts: Toast[]; confirm: ConfirmRequest | null }>({ toasts: [], confirm: null })

let nextId = 1

export function dismissToast(id: number): void {
  feedback.set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) }))
}

export function toast(message: string, options: Partial<Pick<Toast, 'tone' | 'action'>> = {}): void {
  const id = nextId++
  feedback.set((state) => ({ toasts: [...state.toasts.slice(-3), { id, message, tone: 'info', ...options }] }))
  setTimeout(() => dismissToast(id), options.tone === 'error' || options.action ? 8000 : 3000)
}

export const toastError = (error: unknown) => toast(errorText(error), { tone: 'error' })

/** 실패를 알림으로 보여주는 비동기 동작 실행기 */
export function attempt(action: () => Promise<unknown>): void {
  action().catch(toastError)
}

export function confirmAction(request: Omit<ConfirmRequest, 'resolve'>): Promise<boolean> {
  return new Promise((resolve) => {
    feedback.get().confirm?.resolve(false)
    feedback.set({
      confirm: {
        ...request,
        resolve: (ok) => {
          feedback.set({ confirm: null })
          resolve(ok)
        },
      },
    })
  })
}
