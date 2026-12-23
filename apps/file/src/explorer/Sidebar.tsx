import { FiMonitor } from 'react-icons/fi'
import { placeIconUrl } from '../lib/api'
import { useStore } from '../lib/store'
import { navigate } from '../state/explorer'
import { useTab, workspace } from '../state/workspace'
import { Branch } from './Branch'
import { Favorites } from './Favorites'

export function Sidebar() {
  const places = useStore(workspace, (state) => state.places)
  const atRoot = useTab((tab) => tab.path === '')
  const group = (kind: 'folder' | 'drive') => places.filter((place) => place.kind === kind).map((place) => (
    <Branch key={place.path} name={place.name} path={place.path} icon={placeIconUrl(place.path)} depth={0} follow={kind === 'drive'} />
  ))
  return (
    <nav className="folders" aria-label="폴더">
      <Favorites />
      <ul role="tree" aria-label="바로 가기">{group('folder')}</ul>
      <button type="button" className={`folders__root${atRoot ? ' branch--current' : ''}`} onClick={() => navigate('')}><FiMonitor />내 PC</button>
      <ul role="tree" aria-label="드라이브">{group('drive')}</ul>
    </nav>
  )
}
