import { useEffect, useState, type ReactNode } from 'react'
import { FiX } from 'react-icons/fi'
import { Modal } from '../components/Modal'
import type { SortKey } from '../explorer/sort'
import { api } from '../lib/api'
import { SIZES, usePreference, type Preferences } from '../lib/preferences'
import { toastError } from '../state/feedback'
import { showSettings } from '../state/layout'
import { activeTab } from '../state/workspace'
import { DataFolder } from './DataFolder'

type KeyOf<T> = { [K in keyof Preferences]: Preferences[K] extends T ? K : never }[keyof Preferences]

function Row({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <label className="setting">
      <span>{label}{note && <small>{note}</small>}</span>
      {children}
    </label>
  )
}

function Toggle({ name, label, note }: { name: KeyOf<boolean>; label: string; note?: string }) {
  const [on, setOn] = usePreference(name)
  return <Row label={label} note={note}><input type="checkbox" checked={on} onChange={(event) => setOn(event.target.checked)} /></Row>
}

/** 다 치기 전의 값은 범위를 벗어날 수 있어, 맞는 값이 되었을 때만 적용한다. */
function Size({ name, label }: { name: keyof typeof SIZES; label: string }) {
  const [size, setSize] = usePreference(name)
  const [draft, setDraft] = useState<string | null>(null)
  const [min, max] = SIZES[name]
  return (
    <Row label={label}>
      <input
        className="field settings__size" type="number" min={min} max={max} value={draft ?? size} onBlur={() => setDraft(null)}
        onChange={(event) => {
          setDraft(event.target.value)
          const next = event.target.valueAsNumber
          if (Number.isInteger(next) && next >= min && next <= max) setSize(next)
        }}
      />
    </Row>
  )
}

function Select<T extends string>({ label, note, value, options, onChange }: {
  label: string; note?: string; value: T; options: { value: T; label: string; disabled?: boolean }[]; onChange: (value: T) => void
}) {
  return (
    <Row label={label} note={note}>
      <select className="field" value={value} onChange={(event) => onChange(event.target.value as T)}>
        {options.map((option) => <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>)}
      </select>
    </Row>
  )
}

function Start() {
  const [start, setStart] = usePreference('start')
  const [folder, setFolder] = usePreference('startFolder')
  const here = activeTab().path
  return (
    <>
      <Select
        label="시작할 때" value={start} options={[{ value: 'tabs', label: '지난번에 열어 둔 탭' }, { value: 'home', label: '내 PC' }, { value: 'folder', label: '정한 폴더' }]}
        onChange={(next) => {
          if (next === 'folder' && !folder) setFolder(here)
          setStart(next)
        }}
      />
      {start === 'folder' && (
        <div className="settings__start">
          <input className="field settings__folder" type="text" aria-label="시작 폴더" spellCheck={false} value={folder} onChange={(event) => setFolder(event.target.value)} />
          <div className="button-row">
            <button type="button" className="btn btn--small" onClick={() => void api.pickFolder(folder).then((picked) => picked && setFolder(picked), toastError)}>고르기…</button>
            <button type="button" className="btn btn--small" disabled={!here || here === folder} onClick={() => setFolder(here)}>지금 폴더 쓰기</button>
          </div>
        </div>
      )}
    </>
  )
}

const SORTS: { value: SortKey; label: string }[] = [
  { value: 'name', label: '이름' }, { value: 'modified', label: '수정한 날짜' }, { value: 'type', label: '유형' }, { value: 'size', label: '크기' },
]

function NewTabSort() {
  const [sort, setSort] = usePreference('sort')
  return (
    <>
      <Select label="새 탭의 정렬" note="목록 머리글로 정렬하면 함께 바뀝니다" value={sort.key} options={SORTS} onChange={(key) => setSort({ ...sort, key })} />
      <Select
        label="정렬 방향" value={sort.descending ? 'down' : 'up'} options={[{ value: 'up', label: '오름차순' }, { value: 'down', label: '내림차순' }]}
        onChange={(way) => setSort({ ...sort, descending: way === 'down' })}
      />
    </>
  )
}

function Shell() {
  const [shell, setShell] = usePreference('shell')
  const [modern, setModern] = useState(true)
  useEffect(() => void api.hasPowershell7().then(setModern, () => undefined), [])
  return (
    <Select
      label="셸" note="새로 여는 터미널부터 적용됩니다" value={shell} onChange={setShell}
      options={[
        { value: 'auto', label: '자동 (있으면 PowerShell 7)' }, { value: 'windows', label: 'Windows PowerShell' },
        { value: 'seven', label: modern ? 'PowerShell 7' : 'PowerShell 7 (설치되지 않음)', disabled: !modern },
      ]}
    />
  )
}

function MarkdownView() {
  const [source, setSource] = usePreference('markdownSource')
  return (
    <Select
      label="마크다운을 열 때" value={source ? 'edit' : 'view'} options={[{ value: 'view', label: '보기' }, { value: 'edit', label: '편집' }]}
      onChange={(next) => setSource(next === 'edit')}
    />
  )
}

export function SettingsDialog() {
  const close = () => showSettings(false)
  return (
    <Modal label="설정" className="settings" onCancel={close}>
      <header>
        <h2>설정</h2>
        <button type="button" className="icon-btn" title="닫기 (Esc)" aria-label="설정 닫기" onClick={close}><FiX /></button>
      </header>
      <div className="settings__body">
        <section>
          <h3>일반</h3>
          <Start />
          <Toggle name="showHidden" label="숨긴 항목 표시" />
          <NewTabSort />
          <Toggle name="confirmDelete" label="휴지통으로 보내기 전에 확인" />
        </section>
        <section>
          <h3>문서</h3>
          <Size name="textSize" label="텍스트 글자 크기" />
          <Toggle name="wrap" label="자동 줄바꿈" />
          <Size name="markdownSize" label="마크다운 글자 크기" />
          <MarkdownView />
        </section>
        <section>
          <h3>터미널</h3>
          <Toggle name="terminal" label="터미널 표시" note="Ctrl+`" />
          <Size name="terminalSize" label="글자 크기" />
          <Shell />
        </section>
        <DataFolder />
      </div>
    </Modal>
  )
}
