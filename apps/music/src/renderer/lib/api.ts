import type { Api } from '@shared/ipc'

declare global {
  interface Window {
    api: Api
  }
}

export const api = window.api

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))
