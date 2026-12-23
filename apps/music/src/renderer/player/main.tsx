import { createRoot } from 'react-dom/client'
import { Feedback } from '../components/Feedback'
import { useStore } from '../lib/store'
import { LibraryPanel } from '../manager/App'
import { connectAccount, connectLibrary } from '../state/library'
import { connectPlayer, windows } from '../state/player'
import { Player } from './App'
import '../skin/tokens.css'
import '../skin/base.css'
import './player.css'
import '../manager/manager.css'

function App() {
  const { managerVisible, shaded, scale } = useStore(windows, (state) => state)
  const expanded = managerVisible && !shaded
  return (
    <div className={expanded ? 'frame music music--expanded' : 'frame music'}>
      <div className="music__player" style={{ zoom: scale }}><Player /></div>
      <section id="library" aria-label="보관함" hidden={!expanded}>
        <LibraryPanel />
      </section>
      <Feedback />
    </div>
  )
}

connectPlayer()
connectAccount()
connectLibrary()
createRoot(document.getElementById('root')!).render(<App />)
