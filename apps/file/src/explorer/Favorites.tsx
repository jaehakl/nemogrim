import { useState } from 'react'
import { Menu } from '../components/Menu'
import { iconUrl } from '../lib/api'
import { useReorder } from '../lib/reorder'
import { useStore } from '../lib/store'
import { navigate } from '../state/explorer'
import { favorites, labelOf, moveFavorite, removeFavorite, renameFavorite, type Favorite } from '../state/favorites'
import { folderItems, openInTab } from '../state/files'
import { Branch } from './Branch'

export function Favorites() {
  const { items, missing } = useStore(favorites, (state) => state)
  const [menu, setMenu] = useState<{ x: number; y: number; item: Favorite } | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const reorder = useReorder('y', moveFavorite)
  return (
    <section data-pin="" className="favorites" aria-label="즐겨찾기">
      <h2>즐겨찾기</h2>
      {!items.length && <p className="muted">폴더를 여기로 끌어오거나 ☆을 누르면 고정됩니다</p>}
      <ul role="tree" aria-label="즐겨찾기">
        {items.map((item, index) => (
          renaming === item.path ? (
            <li key={item.path}>
              <input
                className="field favorites__name" type="text" autoFocus defaultValue={labelOf(item)} aria-label="즐겨찾기 이름"
                onFocus={(event) => event.target.select()} onBlur={() => setRenaming(null)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return
                  if (event.key === 'Enter') renameFavorite(item.path, event.currentTarget.value)
                  if (event.key === 'Enter' || event.key === 'Escape') setRenaming(null)
                }}
              />
            </li>
          ) : (
            <Branch
              key={item.path} name={labelOf(item)} path={item.path} icon={iconUrl({ name: '', path: item.path, isDir: true })} depth={0} follow={false}
              faded={missing.has(item.path)} index={index}
              onPointerDown={(event) => reorder.onPointerDown(event, index)} skipClick={reorder.wasDragged}
              onMenu={(x, y) => setMenu({ x, y, item })}
            />
          )
        ))}
      </ul>
      {menu && (
        <Menu
          x={menu.x} y={menu.y} onClose={() => setMenu(null)}
          items={[
            { label: '열기', run: () => navigate(menu.item.path) },
            { label: '새 탭에서 열기', run: () => openInTab(menu.item.path) },
            'separator',
            { label: '표시 이름 바꾸기', run: () => setRenaming(menu.item.path) },
            { label: '즐겨찾기에서 제거', run: () => removeFavorite(menu.item.path) },
            ...(missing.has(menu.item.path) ? [] : ['separator' as const, ...folderItems(menu.item.path, menu.x, menu.y)]),
          ]}
        />
      )}
    </section>
  )
}
