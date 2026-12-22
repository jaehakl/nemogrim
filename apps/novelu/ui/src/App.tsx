import { Navigate, Route, Routes } from 'react-router-dom'
import { HomePage } from './pages/HomePage'
import { StagePage } from './pages/StagePage'

export function App() {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/stories/:storyId" element={<StagePage />} />
      <Route path="/stories/:storyId/replay" element={<StagePage replay />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
