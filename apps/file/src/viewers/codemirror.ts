import { indentWithTab } from '@codemirror/commands'
import { LanguageDescription } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { openSearchPanel, search } from '@codemirror/search'
import { Compartment, EditorState, type Extension } from '@codemirror/state'
import { oneDark } from '@codemirror/theme-one-dark'
import { EditorView, keymap } from '@codemirror/view'
import { basicSetup } from 'codemirror'

const korean = EditorState.phrases.of({
  Find: '찾기', Replace: '바꾸기', next: '다음', previous: '이전', all: '모두 선택', 'match case': '대소문자 구분',
  'by word': '단어 단위', regexp: '정규식', close: '닫기', 'current match': '현재 결과', 'on line': '줄',
  replace: '바꾸기', 'replace all': '모두 바꾸기', 'replaced match on line $': '$줄에서 바꿨습니다', 'replaced $ matches': '$곳을 바꿨습니다',
})

const language = new Compartment()
const access = new Compartment()
/** 화면에서 떼어 둔 동안에는 아무도 듣지 않는다. */
const listener = new Compartment()

/** 자동 줄바꿈 */
const folding = new Compartment()

const locking = (locked: boolean): Extension => EditorState.readOnly.of(locked)

const wrapping = (on: boolean): Extension => (on ? EditorView.lineWrapping : [])
export const setWrapping = (view: EditorView, on: boolean) => view.dispatch({ effects: folding.reconfigure(wrapping(on)) })

/** 기억해 둔 상태를 화면에 올릴 수 있게 한다. 처음이면 편집 기능을 갖춰 새로 만든다. */
export function prepare(state: EditorState, locked: boolean, wrap: boolean): EditorState {
  if (access.get(state) !== undefined) return state.update({ effects: [access.reconfigure(locking(locked)), folding.reconfigure(wrapping(wrap))] }).state
  return EditorState.create({
    doc: state.doc,
    extensions: [
      basicSetup, oneDark, korean, search({ top: true }), keymap.of([indentWithTab]), folding.of(wrapping(wrap)),
      language.of([]), access.of(locking(locked)), listener.of([]),
    ],
  })
}

export function createEditor(parent: HTMLElement, state: EditorState, fileName: string, onChange: (state: EditorState) => void): EditorView {
  const view = new EditorView({ parent, state })
  view.dispatch({ effects: listener.reconfigure(EditorView.updateListener.of((update) => onChange(update.state))) })
  onChange(view.state)
  const description = LanguageDescription.matchFilename(languages, fileName)
  void (description?.load() ?? Promise.resolve([])).then((support: Extension) => {
    if (view.dom.isConnected) view.dispatch({ effects: language.reconfigure(support) })
  }, () => undefined)
  return view
}

export { openSearchPanel }
