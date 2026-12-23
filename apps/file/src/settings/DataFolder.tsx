import { useEffect, useState } from 'react'
import { FiFolder } from 'react-icons/fi'
import { api, errorText, type Location } from '../lib/api'
import { choose, toast, toastError } from '../state/feedback'
import { showSettings } from '../state/layout'
import { confirmClose } from '../state/start'
import { openTab } from '../state/tabs'

/** 저장 폴더를 바꾸고 다시 시작한다. 바꾸지 않았으면 이유나 null을 돌려준다. */
async function change(value: string): Promise<string | null> {
  try {
    const next = await api.checkLocation(value)
    if (next.same) {
      await api.moveLocation(value, true)
      toast('저장 폴더를 적어 두었습니다')
      return null
    }
    let keep = true
    if (next.used) {
      const answer = await choose({
        title: '이 폴더에 이미 설정이 있습니다', body: next.folder,
        choices: [{ value: 'overwrite', label: '지금 설정으로 덮어쓰기', tone: 'danger' }, { value: 'use', label: '그 폴더의 설정 쓰기', tone: 'primary' }],
      })
      if (!answer) return null
      keep = answer === 'overwrite'
    } else {
      const answer = await choose({
        title: '저장 폴더를 바꾸고 다시 시작할까요?', body: `지금 설정을 ${next.folder}(으)로 복사합니다. 이전 폴더는 지우지 않습니다.`,
        choices: [{ value: 'move', label: '바꾸고 다시 시작', tone: 'primary' }],
      })
      if (!answer) return null
    }
    if (!(await confirmClose())) return null
    await api.moveLocation(value, keep)
    await api.restart()
    return null
  } catch (error) {
    return errorText(error)
  }
}

export function DataFolder() {
  const [location, setLocation] = useState<Location | null>(null)
  const [value, setValue] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const load = () => api.dataLocation().then((found) => {
    setLocation(found)
    setValue(found.value)
  }, toastError)
  useEffect(() => void load(), [])
  if (!location) return null

  const apply = async () => {
    setBusy(true)
    setProblem(null)
    const failed = await change(value)
    setProblem(failed)
    setBusy(false)
    if (!failed) {
      const typed = value
      await load()
      setValue(typed)
    }
  }
  const pick = () => api.pickFolder(value).then((folder) => folder && setValue(folder), toastError)
  return (
    <section>
      <h3>저장 폴더</h3>
      <p className="muted">설정, 탭, 즐겨찾기를 두는 곳입니다. 드라이브 없이 적으면 실행 파일이 있는 폴더를 기준으로 합니다.</p>
      <div className="setting">
        <span>지금 폴더</span>
        <button
          type="button" className="settings__path" title="새 탭에서 열기"
          onClick={() => {
            showSettings(false)
            openTab(location.folder)
          }}
        >
          <FiFolder />{location.folder}
        </button>
      </div>
      {location.fallback && <p className="settings__problem" role="alert">적힌 폴더를 쓸 수 없어 기본 폴더를 쓰고 있습니다.</p>}
      {location.fixed ? <p className="muted">{location.fixed}</p> : (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void apply()
          }}
        >
          <input className="field settings__folder" type="text" aria-label="저장 폴더" spellCheck={false} value={value} onChange={(event) => setValue(event.target.value)} />
          <div className="button-row">
            <button type="button" className="btn btn--small" onClick={() => void pick()}>고르기…</button>
            <button type="button" className="btn btn--small" disabled={value === location.standard} onClick={() => setValue(location.standard)}>기본값</button>
            <button type="submit" className="btn btn--small btn--primary" disabled={busy || !value.trim() || (value === location.value && !location.fallback)}>적용</button>
          </div>
          {problem && <p className="settings__problem" role="alert">{problem}</p>}
        </form>
      )}
    </section>
  )
}
