import { Component } from 'react'
import type { ErrorInfo, ReactNode } from 'react'

type Props = { children: ReactNode }
type State = { hasError: boolean; message: string }

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'Unexpected error' }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('UI ErrorBoundary:', error, info)
  }

  render() {
    if (!this.state.hasError) return this.props.children
    let display = this.state.message
    try {
      const parsed = JSON.parse(this.state.message) as { error?: string; operationType?: string; path?: string }
      if (parsed?.error) {
        display = `${parsed.error}${parsed.path ? ` (${parsed.operationType || 'op'}: ${parsed.path})` : ''}`
      }
    } catch {}
    return (
      <div className="h-[100dvh] grid place-items-center p-4 bg-[#f0f2f5] dark:bg-[#0b141a] text-gray-900 dark:text-gray-100">
        <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#202c33] shadow-lg p-6 space-y-3 text-center">
          <div className="text-4xl">⚠️</div>
          <h1 className="text-lg font-bold">حدث خطأ غير متوقع / Something went wrong</h1>
          <p className="text-xs text-gray-500 break-words">{display}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="w-full rounded-lg bg-[#00a884] text-white py-2 font-medium"
          >
            إعادة التحميل / Reload
          </button>
        </div>
      </div>
    )
  }
}
