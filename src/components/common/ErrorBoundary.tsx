import { Component, type ReactNode } from 'react'
import { Disc3, Home, RotateCcw } from 'lucide-react'
import { recordError } from '../../services/observability'
import { recoverFromChunkError } from '../../utils/chunkRecovery'

interface State {
  failed: boolean
}

/**
 * Global safety net: a render crash anywhere shows a premium recovery
 * screen (retry / reload / home) instead of a blank page. Your library
 * and playlists are stored separately and survive this.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { failed: false }

  static getDerivedStateFromError(): State {
    return { failed: true }
  }

  componentDidCatch(error: Error) {
    // Sanitized, on-device only (admin Diagnostics); the raw error is
    // never surfaced — it can embed user data or internal paths.
    recordError('render', error)
    // Stale hashed chunk after a deploy (e.g. expanding the player
    // in a tab opened before the deploy): reload once, guarded, so
    // the user never sits on this screen for a self-healing error.
    recoverFromChunkError(error)
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div role="alert" className="grid min-h-dvh place-items-center bg-ink px-5 text-cream">
        <div className="w-full max-w-md rounded-[28px] border border-line bg-panel p-8 text-center shadow-2xl shadow-black/60">
          <span className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-cobalt/[0.18] text-cobalt-bright">
            <Disc3 size={30} />
          </span>
          <p className="eyebrow mt-6">VIBEIFY</p>
          <h1 className="mt-3 font-display text-[30px] font-semibold leading-tight">
            The music <em className="text-cobalt-bright">skipped a beat.</em>
          </h1>
          <p className="mt-3 text-[14px] leading-relaxed text-fog">
            Something went wrong on this screen. Your liked songs and playlists
            are safe — try again, or reload the app.
          </p>
          <div className="mt-7 flex flex-col gap-3 sm:flex-row">
            <button
              onClick={() => this.setState({ failed: false })}
              className="btn-cobalt flex min-h-[50px] flex-1 items-center justify-center gap-2 rounded-full text-sm font-bold"
            >
              <RotateCcw size={16} /> Try again
            </button>
            <button
              onClick={() => {
                window.location.hash = '#/'
                window.location.reload()
              }}
              className="btn-glass flex min-h-[50px] flex-1 items-center justify-center gap-2 rounded-full text-sm font-bold text-cream"
            >
              <Home size={16} /> Reload app
            </button>
          </div>
        </div>
      </div>
    )
  }
}
