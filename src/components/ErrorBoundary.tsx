import React from 'react';

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends React.Component<React.PropsWithChildren, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('Application error:', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <div role="alert" style={{ padding: '40px', textAlign: 'center' }}>
        <h2>Something went wrong</h2>
        <p>{String(this.state.error)}</p>
        <button className="btn-primary" style={{ margin: '0 auto' }} onClick={() => window.location.reload()}>
          Reload
        </button>
      </div>
    );
  }
}
