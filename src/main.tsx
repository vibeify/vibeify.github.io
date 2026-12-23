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
// If a reused <img> later gets a working src, un-hide it.
document.addEventListener(
  'load',
  (e) => {
    const el = e.target as HTMLElement | null
    if (el?.tagName === 'IMG') (el as HTMLImageElement).style.visibility = ''
  },
  true,
)

// Global safety nets: log-free recovery for stray async failures so a
// single rejected promise never surfaces as a broken page.
window.addEventListener('unhandledrejection', (e) => {
  // Media play() interruptions and aborted fetches are expected noise.
  const reason = e.reason as { name?: string } | null
  if (reason?.name === 'AbortError') e.preventDefault()
})

const rootEl = document.getElementById('root')
if (!rootEl) throw new Error('VIBEIFY root element missing')
createRoot(rootEl).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
