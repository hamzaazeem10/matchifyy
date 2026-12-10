import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Fonts are bundled with the app (no third-party font requests).
import '@fontsource-variable/oswald'
import '@fontsource-variable/archivo'
import './index.css'
import App from './App.tsx'
import { initTheme } from './utils/theme'

initTheme()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
