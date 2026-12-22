import { createRoot } from 'react-dom/client'
import { App } from './App'
import './styles/tokens.css'
import './styles/global.css'
import './styles/library.css'
import './styles/player.css'
import './styles/editor.css'

createRoot(document.getElementById('root')!).render(<App />)
