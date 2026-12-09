import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let friendly = 'Something unexpected happened while loading ANIKORA.';
    try {
      const parsed = JSON.parse(error.message) as {
        error?: string;
        operationType?: string;
        path?: string;
      };
      if (parsed && parsed.error) {
        if (parsed.error.toLowerCase().includes('permission')) {
          friendly = 'You do not have permission to perform that action. Try signing in again.';
        } else {
          friendly = `Database operation failed (${parsed.operationType ?? 'sync'}). Please retry.`;
        }
      }
    } catch {
      if (error.message) {
        friendly = error.message;
      }
    }
    return { hasError: true, message: friendly };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('ANIKORA ErrorBoundary caught:', error, info.componentStack);
  }

  handleReload = () => {
    this.setState({ hasError: false, message: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#121216] text-[#F7F7FA] flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl bg-[#1A1A22] border border-[#FF6B00]/35 p-6 text-center space-y-4 shadow-2xl">
            <div className="w-12 h-12 rounded-xl bg-[#FF6B00]/15 border border-[#FF6B00]/40 text-[#FF8533] flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h2 className="font-display text-xl font-extrabold text-white">
              Connection Interrupted
            </h2>
            <p className="text-sm text-[#B8B8C7] leading-relaxed">{this.state.message}</p>
            <button
              type="button"
              onClick={this.handleReload}
              className="ani-btn-primary inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-sm font-bold"
            >
              <RefreshCw className="w-4 h-4" />
              Return to ANIKORA
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
