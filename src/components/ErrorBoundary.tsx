import React from 'react';
import { Icon } from './Icon';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  title?: string;
  description?: string;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      error,
    };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    console.error('[DUITKU ErrorBoundary]', error, errorInfo);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleTryRecover = () => {
    this.setState({ hasError: false, error: null });
    this.props.onReset?.();
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        style={{
          minHeight: '55vh',
          display: 'grid',
          placeItems: 'center',
          padding: '24px',
          background: 'var(--sf)',
        }}
      >
        <div
          className="card"
          style={{
            maxWidth: '460px',
            width: '100%',
            padding: '28px',
            display: 'grid',
            gap: '16px',
            textAlign: 'center',
          }}
        >
          <div style={{ display: 'grid', placeItems: 'center' }}>
            <div className="lgm" style={{ width: '52px', height: '52px', borderRadius: '16px' }}>
              <Icon name="wallet" />
            </div>
          </div>

          <div style={{ display: 'grid', gap: '6px' }}>
            <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 800, color: 'var(--ink)' }}>
              {this.props.title || 'Terjadi Gangguan Tampilan'}
            </h2>
            <p style={{ margin: 0, fontSize: '14px', color: 'var(--mut)', lineHeight: 1.5 }}>
              {this.props.description ||
                'Halaman mengalami kesalahan tak terduga. Data keuanganmu tetap aman. Muat ulang untuk melanjutkan.'}
            </p>
          </div>

          {this.state.error?.message && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: '14px',
                background: 'rgba(224, 97, 138, 0.12)',
                color: 'var(--neg)',
                fontSize: '12px',
                fontWeight: 600,
                wordBreak: 'break-word',
              }}
            >
              {this.state.error.message}
            </div>
          )}

          <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap' }}>
            {this.props.onReset && (
              <button type="button" className="btn ghost" onClick={this.handleTryRecover}>
                Coba Lagi
              </button>
            )}
            <button type="button" className="btn lime" onClick={this.handleReload}>
              <Icon name="history" />
              Muat Ulang
            </button>
          </div>
        </div>
      </div>
    );
  }
}
