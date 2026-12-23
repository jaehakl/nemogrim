import { writePreference } from '../lib/preferences'
import { createStore } from '../lib/store'
import { focusTerminal } from '../terminal/sessions'
import { workspace } from './workspace'

export const layout = createStore({ settings: false })

export const showSettings = (on: boolean) => layout.set({ settings: on })

export const focusList = () => document.querySelector<HTMLElement>('.files__scroll')?.focus({ preventScroll: true })

export function showTerminal(on: boolean): void {
  writePreference('terminal', on)
  if (on) requestAnimationFrame(() => focusTerminal(workspace.get().active))
  else focusList()
}
