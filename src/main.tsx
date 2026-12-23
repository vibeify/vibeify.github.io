import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './app/App'
import { ErrorBoundary } from './components/common/ErrorBoundary'
import './styles/index.css'
import { initPwa } from './services/pwa'

initPwa()

// Global image fallback: any artwork/avatar that fails to load hides
// cleanly instead of showing a broken-image icon (Artwork/ArtistAvatar
// already handle their own fallbacks; this covers raw <img> usages).
document.addEventListener(
  'error',
  (e) => {
    const el = e.target as HTMLElement | null
    if (el?.tagName === 'IMG') (el as HTMLImageElement).style.visibility = 'hidden'
  },
  true,
)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
