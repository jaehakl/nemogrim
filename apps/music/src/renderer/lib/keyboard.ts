/** 글자를 입력하는 요소에서는 전역 단축키를 쓰지 않는다. */
export function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target instanceof HTMLInputElement) return !['range', 'checkbox', 'radio', 'button'].includes(target.type)
  return Boolean(target.closest('textarea, select, [contenteditable="true"]'))
}
