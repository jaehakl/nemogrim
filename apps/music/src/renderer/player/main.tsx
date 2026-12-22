import { createRoot } from 'react-dom/client'
import { connectAccount } from '../state/library'
import { connectPlayer, connectProblems, windows } from '../state/player'
import { App } from './App'
import '../skin/tokens.css'
import '../skin/base.css'
import './player.css'

connectPlayer()
connectAccount()
connectProblems(() => !windows.get().managerVisible)
createRoot(document.getElementById('root')!).render(<App />)
