import { FiPlus, FiX } from 'react-icons/fi'
import { iconUrl } from '../lib/api'
import { nameOf } from '../lib/paths'
import { useReorder } from '../lib/reorder'
import { useStore } from '../lib/store'
import { activateTab, closeTab, moveTab, openTab } from '../state/tabs'
import { workspace } from '../state/workspace'
import { terminals } from '../terminal/sessions'

export function TabBar() {
  const tabs = useStore(workspace, (state) => state.tabs)
  const active = useStore(workspace, (state) => state.active)
  const views = useStore(terminals, (state) => state.views)
  const reorder = useReorder('x', moveTab)
  return (
    <div className="tab-bar">
      <div className="tab-bar__tabs" role="tablist" aria-label="폴더 탭">
        {tabs.map((tab, index) => (
          <div
            key={tab.id} role="tab" aria-selected={tab.id === active} data-index={index} data-tab={tab.id} data-drop={tab.path || undefined}
            className="tab" title={tab.path || '내 PC'}
            onPointerDown={(event) => {
              if (event.button === 0) activateTab(tab.id)
              reorder.onPointerDown(event, index)
            }}
            onMouseDown={(event) => event.button === 1 && event.preventDefault()}
            onAuxClick={(event) => event.button === 1 && void closeTab(tab.id)}
          >
            {tab.path && <img src={iconUrl({ name: '', path: tab.path, isDir: true })} alt="" draggable={false} />}
            <span>{nameOf(tab.path)}</span>
            {views.get(tab.id)?.running && <i className="tab__running" title="터미널에서 명령을 실행 중" />}
            <button
              type="button" className="tab__close" tabIndex={-1} title="닫기 (Ctrl+W)" aria-label={`${nameOf(tab.path)} 탭 닫기`}
              onPointerDown={(event) => event.stopPropagation()} onClick={() => void closeTab(tab.id)}
            ><FiX /></button>
          </div>
        ))}
      </div>
      <button type="button" className="icon-btn icon-btn--small" title="새 탭 (Ctrl+T)" aria-label="새 탭" onClick={() => openTab()}><FiPlus /></button>
    </div>
  )
}
