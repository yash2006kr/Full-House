import React from 'react';
import { AlertTriangle, Home, RefreshCw } from 'lucide-react';
import { recordDiagnostic } from '../../lib/diagnostics';

interface ErrorBoundaryProps {
  sectionName: string;
  children: React.ReactNode;
  onResetSection?: () => void;
  fallbackHomePath?: string;
  compact?: boolean;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unexpected rendering error',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    recordDiagnostic({
      category: 'RENDER_ERROR',
      action: `Render:${this.props.sectionName}`,
      message: error.message || 'Component render crash caught by ErrorBoundary',
      error,
      componentStack: info?.componentStack || undefined,
    });
  }

  private handleRetry = () => {
    this.setState({ hasError: false, errorMessage: '' });
    if (this.props.onResetSection) {
      this.props.onResetSection();
    }
  };

  private handleReturnHome = () => {
    this.setState({ hasError: false, errorMessage: '' });
    if (this.props.onResetSection) {
      this.props.onResetSection();
    }
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        className={`rounded-2xl border-2 border-[#D9AE39]/70 bg-white shadow-lg ${
          this.props.compact ? 'p-5 my-3' : 'p-6 sm:p-8 max-w-xl mx-auto my-8'
        }`}
      >
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-[#FFF6DB] border border-[#D9AE39]/60 text-[#8F6510] flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div className="space-y-2 flex-1 min-w-0">
            <div className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-[#8F6510]">
              FULL HOUSE &bull; {this.props.sectionName}
            </div>
            <h2 className="text-base sm:text-lg font-extrabold text-[#17364C]">
              Something went wrong while loading this section.
            </h2>
            <p className="text-xs sm:text-sm text-[#4E6272] leading-relaxed">
              Your confirmed progress remains saved. You can safely try again or return to your dashboard.
            </p>
            {this.state.errorMessage && (
              <div className="rounded-lg bg-[#FFF9EE] border border-[#E3DCCB] px-3 py-2 text-[11px] font-mono text-[#5A6E7E] break-words">
                Diagnostic: {this.state.errorMessage}
              </div>
            )}
            <div className="flex flex-wrap gap-2.5 pt-2">
              <button
                type="button"
                onClick={this.handleRetry}
                className="px-4 py-2 rounded-xl bg-[#004B59] hover:bg-[#003A48] text-[#FFF4DF] text-xs font-extrabold uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Try Again
              </button>
              {this.props.onResetSection && (
                <button
                  type="button"
                  onClick={this.handleReturnHome}
                  className="px-4 py-2 rounded-xl bg-[#FFF9EE] hover:bg-[#FFF4DF] border border-[#D7C9AA] text-[#17364C] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Home className="w-3.5 h-3.5 text-[#004B59]" /> Return to Dashboard
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }
}
