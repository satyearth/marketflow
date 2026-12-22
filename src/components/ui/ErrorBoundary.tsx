import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from './Button';

interface ErrorBoundaryProps {
  children: ReactNode;
  resetKey?: string;
  onGoOverview?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message ? error.message.slice(0, 240) : 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('MarketFlow UI error boundary caught an error:', error, info.componentStack);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, errorMessage: '' });
    }
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleGoOverview = () => {
    this.setState({ hasError: false, errorMessage: '' });
    if (this.props.onGoOverview) {
      this.props.onGoOverview();
    } else {
      window.location.assign('/overview');
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        aria-live="assertive"
        style={{
          minHeight: '100dvh',
          display: 'grid',
          placeItems: 'center',
          padding: 24,
          background: 'var(--bg-canvas)',
          color: 'var(--text)',
          fontFamily: 'var(--font-sans)',
        }}
      >
        <section
          className="wb-panel"
          style={{
            width: '100%',
            maxWidth: 460,
            padding: 24,
            gap: 14,
            borderRadius: 'var(--radius-lg)',
            border: '1px solid var(--line)',
            background: 'var(--surface)',
          }}
        >
          <span
            className="wb-badge is-down"
            style={{ width: 'fit-content' }}
          >
            Workspace error
          </span>
          <h1 style={{ fontSize: 18, lineHeight: 1.3, color: 'var(--text)' }}>
            Something went wrong while rendering this view
          </h1>
          <p style={{ fontSize: 13.5, lineHeight: 1.5, color: 'var(--text-muted)' }}>
            {this.state.errorMessage || 'An unexpected rendering error occurred.'}
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, paddingTop: 4 }}>
            <Button size="S" intent="primary" onClick={this.handleReload}>
              Reload page
            </Button>
            <Button size="S" intent="secondary" onClick={this.handleGoOverview}>
              Go to Overview
            </Button>
          </div>
        </section>
      </div>
    );
  }
}
