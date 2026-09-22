import React from 'react';

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null, errorInfo: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error('[RiderSync ErrorBoundary caught]:', error, errorInfo);
    this.setState({ errorInfo });
  }

  handleReload = () => {
    window.location.reload();
  };

  handleGoHome = () => {
    window.location.href = '/';
  };

  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          display: 'flex',
          minHeight: '100vh',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#0a0a0c',
          color: '#f3f4f6',
          padding: '24px',
          fontFamily: 'Inter, system-ui, sans-serif'
        }}>
          <div style={{
            maxWidth: '480px',
            width: '100%',
            background: '#14151a',
            border: '1px solid #262833',
            borderRadius: '16px',
            padding: '32px 28px',
            textAlign: 'center',
            boxShadow: '0 20px 40px rgba(0,0,0,0.6)'
          }}>
            <div style={{
              width: '56px',
              height: '56px',
              borderRadius: '50%',
              background: 'rgba(239, 68, 68, 0.15)',
              border: '1px solid rgba(239, 68, 68, 0.3)',
              color: '#ef4444',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '24px',
              marginBottom: '18px'
            }}>
              ⚠️
            </div>

            <h2 style={{
              fontSize: '20px',
              fontWeight: 800,
              letterSpacing: '-0.02em',
              margin: '0 0 8px 0',
              color: '#ffffff'
            }}>
              Something Went Off Route
            </h2>

            <p style={{
              fontSize: '13.5px',
              color: '#9ca3af',
              lineHeight: 1.5,
              margin: '0 0 24px 0'
            }}>
              The application encountered an unexpected error while rendering this screen. Don't worry, your ride data remains safe on the server.
            </p>

            <div style={{ display: 'flex', gap: '10px', justifyContent: 'center' }}>
              <button
                type="button"
                onClick={this.handleReload}
                style={{
                  padding: '10px 18px',
                  borderRadius: '9px',
                  fontSize: '13px',
                  fontWeight: 700,
                  border: 'none',
                  background: 'var(--accent-teal, #14b8a6)',
                  color: '#042f2e',
                  cursor: 'pointer'
                }}
              >
                Reload Ride App
              </button>

              <button
                type="button"
                onClick={this.handleGoHome}
                style={{
                  padding: '10px 18px',
                  borderRadius: '9px',
                  fontSize: '13px',
                  fontWeight: 700,
                  border: '1px solid #374151',
                  background: '#1f2937',
                  color: '#e5e7eb',
                  cursor: 'pointer'
                }}
              >
                Go to Home
              </button>
            </div>

            {process.env.NODE_ENV === 'development' && this.state.error && (
              <details style={{
                marginTop: '20px',
                textAlign: 'left',
                background: '#090a0f',
                padding: '12px',
                borderRadius: '8px',
                fontSize: '11px',
                color: '#f87171',
                overflowX: 'auto'
              }}>
                <summary style={{ cursor: 'pointer', color: '#9ca3af' }}>Developer Trace</summary>
                <pre style={{ marginTop: '8px', whiteSpace: 'pre-wrap' }}>
                  {this.state.error.toString()}
                </pre>
              </details>
            )}
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
