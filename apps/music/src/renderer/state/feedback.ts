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

export interface PromptRequest {
  title: string
  label: string
  value: string
  confirmLabel: string
  resolve: (value: string | null) => void
}

export const feedback = createStore<{ toasts: Toast[]; confirm: ConfirmRequest | null; prompt: PromptRequest | null; busy: number }>({
  toasts: [], confirm: null, prompt: null, busy: 0,
})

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

/** 글자 하나를 입력받는다. 취소하거나 비워 두면 null. */
export function promptText(request: Omit<PromptRequest, 'resolve' | 'value'> & { value?: string }): Promise<string | null> {
  return new Promise((resolve) => {
    feedback.get().prompt?.resolve(null)
    feedback.set({
      prompt: {
        value: '', ...request,
        resolve: (value) => {
          feedback.set({ prompt: null })
          resolve(value?.trim() || null)
        },
      },
    })
  })
}

/** 유튜브에 반영되기를 기다리는 동작. 진행 중임을 아래쪽에 표시한다. */
export async function working<T>(action: () => Promise<T>): Promise<T> {
  feedback.set((state) => ({ busy: state.busy + 1 }))
  try {
    return await action()
  } finally {
    feedback.set((state) => ({ busy: state.busy - 1 }))
  }
}
