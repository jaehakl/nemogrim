import { useEffect } from 'react'
import { Feedback } from './components/Feedback'
import { Splitter } from './components/Splitter'
import { FileList } from './explorer/FileList'
import { RenameDialog } from './explorer/RenameDialog'
import { PathBar } from './explorer/PathBar'
import { installShortcuts } from './explorer/shortcuts'
import { Sidebar } from './explorer/Sidebar'
import { TabBar } from './explorer/TabBar'
import { usePreference } from './lib/preferences'
import { useStore } from './lib/store'
import { SettingsDialog } from './settings/SettingsDialog'
import { layout, showTerminal } from './state/layout'
import { TerminalPane } from './terminal/TerminalPane'
import { PreviewPane } from './viewers/PreviewPane'

export function App() {
  const [sidebar, setSidebar] = usePreference('sidebarWidth')
  const [list, setList] = usePreference('listWidth')
  const [height, setHeight] = usePreference('terminalHeight')
  const [terminal] = usePreference('terminal')
  const settings = useStore(layout, (state) => state.settings)
  useEffect(installShortcuts, [])
  return (
    // 웹 화면의 기본 메뉴는 글자를 다루는 곳에서만 쓴다.
    <div className="app" onContextMenu={(event) => !(event.target as HTMLElement).closest('input, .preview, .terminal') && event.preventDefault()}>
      <PathBar />
      <main className="app__main">
        <div className="app__pane" style={{ width: sidebar }}><Sidebar /></div>
        <Splitter axis="x" value={sidebar} min={140} max={() => window.innerWidth - list - 260} onChange={setSidebar} label="폴더 너비" />
        <div className="app__pane app__pane--list" style={{ width: list }}>
          <TabBar />
          <FileList />
          {terminal && (
            <>
              <Splitter axis="y" reverse value={height} min={90} max={() => window.innerHeight - 280} onChange={setHeight} label="터미널 높이" />
              <div className="app__terminal" style={{ height }}><TerminalPane onClose={() => showTerminal(false)} /></div>
            </>
          )}
        </div>
        <Splitter axis="x" value={list} min={240} max={() => window.innerWidth - sidebar - 260} onChange={setList} label="목록 너비" />
        <PreviewPane />
      </main>
      {settings && <SettingsDialog />}
      <RenameDialog />
      <Feedback />
    </div>
  )
}
