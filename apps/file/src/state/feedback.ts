import { errorText } from '../lib/api'
import { createStore } from '../lib/store'

export interface Toast { id: number; message: string; tone: 'info' | 'error' }

export interface Choice { value: string; label: string; tone?: 'primary' | 'danger' }
export interface Question {
  title: string
  body?: string
  /** 관련된 파일 이름 */
  items?: string[]
  choices: Choice[]
  resolve: (value: string | null) => void
}

export const feedback = createStore<{ toasts: Toast[]; question: Question | null }>({ toasts: [], question: null })

let nextId = 1

export function dismissToast(id: number): void {
  feedback.set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) }))
}

export function toast(message: string, tone: Toast['tone'] = 'info'): void {
  const id = nextId++
  // 같은 알림은 쌓지 않는다.
  feedback.set((state) => ({ toasts: [...state.toasts.filter((toast) => toast.message !== message).slice(-3), { id, message, tone }] }))
  setTimeout(() => dismissToast(id), tone === 'error' ? 8000 : 3000)
}

export const toastError = (error: unknown) => toast(errorText(error), 'error')

/** 실패를 알림으로 보여주는 비동기 동작 실행기 */
export function attempt(action: () => Promise<unknown>): void {
  action().catch(toastError)
}

/** 고른 값을 돌려준다. 취소하면 null이다. 먼저 뜬 질문은 취소된다. */
export function choose(question: Omit<Question, 'resolve'>): Promise<string | null> {
  return new Promise((done) => {
    feedback.get().question?.resolve(null)
    feedback.set({
      question: {
        ...question,
        resolve: (value) => {
          feedback.set({ question: null })
          done(value)
        },
      },
    })
  })
}
