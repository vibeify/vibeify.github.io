import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './app/App'
import { ErrorBoundary } from './components/common/ErrorBoundary'
import './styles/index.css'
import { installObservability } from './services/observability'
import { initPwa } from './services/pwa'
import { installCopyLock } from './services/copyLock'

initPwa()
installObservability()
installCopyLock()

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
// If a reused <img> later gets a working src, un-hide it.
document.addEventListener(
  'load',
  (e) => {
    const el = e.target as HTMLElement | null
    if (el?.tagName === 'IMG') (el as HTMLImageElement).style.visibility = ''
  },
  true,
)

// Stray async failures are captured (sanitized, on-device only) by
// installObservability above; aborts/play() interruptions are noise.

const rootEl = document.getElementById('root')
if (!rootEl) throw new Error('VIBEIFY root element missing')
createRoot(rootEl).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
