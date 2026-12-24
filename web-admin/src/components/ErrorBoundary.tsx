import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { isChunkLoadError } from '../utils/lazyWithRetry';

interface ErrorBoundaryProps {
  children: ReactNode;
  resetKey?: string | number;
  fullScreen?: boolean;
  title?: string;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Admin UI render error:', error, info.componentStack);
  }

  override componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  private handleRetry = () => {
    this.setState({ error: null });
    this.props.onReset?.();
  };

  private handleReload = () => {
    window.location.reload();
  };

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    const isChunk = isChunkLoadError(error);
    const heading =
      this.props.title ??
      (isChunk ? 'Updated version available' : 'Something went wrong');
    const description = isChunk
      ? 'A newer version of Sky Track was published or the module failed to download. Reload the page to load the latest files.'
      : error.message || 'An unexpected error prevented this view from rendering.';

    const card = (
      <section className="panel" role="alert" style={{ maxWidth: this.props.fullScreen ? 460 : undefined, width: '100%' }}>
        <div className="empty-state">
          <AlertTriangle size={28} style={{ color: 'var(--warning-text)' }} aria-hidden="true" />
          <strong>{heading}</strong>
          <span>{description}</span>
          <div className="flex flex-wrap items-center justify-center gap-[8px]" style={{ marginTop: 8 }}>
            <button type="button" className="btn btn-primary" onClick={this.handleReload}>
              <RefreshCw size={14} />
              <span>Reload page</span>
            </button>
            {!isChunk && (
              <button type="button" className="btn btn-secondary" onClick={this.handleRetry}>
                <span>Try again</span>
              </button>
            )}
          </div>
        </div>
      </section>
    );

    if (this.props.fullScreen) {
      return (
        <div
          className="flex min-h-screen items-center justify-center p-[24px]"
          style={{ background: 'var(--bg)', color: 'var(--text)' }}
        >
          {card}
        </div>
      );
    }

    return card;
  }
}
