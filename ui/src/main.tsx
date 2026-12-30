import { Component, StrictMode, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';

class AppErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[AI Price Hub] UI runtime error:', error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex h-screen flex-col items-center justify-center gap-3 bg-[var(--bg)] p-6 text-center text-[var(--ink)]">
          <div className="text-[15px] font-semibold">界面渲染遇到异常</div>
          <div className="max-w-[520px] rounded-xl border border-[var(--border)] bg-[var(--surface-solid)] px-3.5 py-2 font-mono text-[12px] text-rose-600 dark:text-rose-400 break-all">
            {this.state.error.message}
          </div>
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            className="rounded-xl bg-[var(--accent)] px-4 py-1.5 text-[13px] font-medium text-white cursor-pointer"
          >
            恢复界面
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>
);
