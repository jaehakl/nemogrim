import { useState } from 'react'
import { Modal } from '../components/Modal'
import { nameOf } from '../lib/paths'
import { useStore } from '../lib/store'
import { files, renamePath } from '../state/files'

function Dialog({ path }: { path: string }) {
  const [name, setName] = useState(nameOf(path))
  const close = () => files.set({ asking: null })
  return (
    <Modal label="폴더 이름 바꾸기" onCancel={close}>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          close()
          void renamePath(path, name.trim())
        }}
      >
        <h2>폴더 이름 바꾸기</h2>
        <p>{path}</p>
        <input className="field rename-dialog__name" type="text" autoFocus spellCheck={false} aria-label="새 폴더 이름" value={name} onFocus={(event) => event.target.select()} onChange={(event) => setName(event.target.value)} />
        <div className="button-row modal__buttons">
          <button type="button" className="btn" onClick={close}>취소</button>
          <button type="submit" className="btn btn--primary" disabled={!name.trim()}>바꾸기</button>
        </div>
      </form>
    </Modal>
  )
}

/** 목록에 보이지 않는 폴더의 이름을 바꾼다. */
export function RenameDialog() {
  const asking = useStore(files, (state) => state.asking)
  return asking && <Dialog key={asking} path={asking} />
}
