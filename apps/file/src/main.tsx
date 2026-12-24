import { createRoot } from 'react-dom/client'
import { loadPreferences } from './lib/preferences'
import './styles/tokens.css'
import './styles/app.css'
import './styles/viewers.css'
import './styles/usage.css'

// 상태를 담는 파일들은 처음 불릴 때 설정을 읽으므로, 설정을 받은 다음 부른다.
await loadPreferences()
const [{ App }, { start }] = await Promise.all([import('./App'), import('./state/start')])
void start()
createRoot(document.getElementById('root')!).render(<App />)
