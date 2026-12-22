import { createRoot } from 'react-dom/client'
import { connectAccount, connectLibrary } from '../state/library'
import { connectPlayer, connectProblems, windows } from '../state/player'
import { App } from './App'
import '../skin/tokens.css'
import '../skin/base.css'
import './manager.css'

connectLibrary()
connectAccount()
connectPlayer()
connectProblems(() => windows.get().managerVisible)
createRoot(document.getElementById('root')!).render(<App />)
