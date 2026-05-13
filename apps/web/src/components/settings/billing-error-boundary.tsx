'use client';

import { Component, createRef, type ReactNode } from 'react';
import { AlertCircle, ExternalLink, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface Props {
  children: ReactNode;
  stripePortalUrl?: string;
}

interface State {
  hasError: boolean;
  retryCount: number;
}

export class BillingErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, retryCount: 0 };
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private errorRef = createRef<HTMLDivElement>();

  static getDerivedStateFromError(): Partial<State> {
    return { hasError: true };
  }

  componentDidCatch() {
    if (this.state.retryCount < 3) {
      const delay = this.state.retryCount === 0 ? 5000 : this.state.retryCount === 1 ? 30000 : 300000;
      this.retryTimer = setTimeout(() => {
        this.setState(prev => ({ hasError: false, retryCount: prev.retryCount + 1 }));
      }, delay);
    }
    setTimeout(() => this.errorRef.current?.focus(), 100);
  }

  componentWillUnmount() {
    if (this.retryTimer) clearTimeout(this.retryTimer);
  }

  handleRetry = () => {
    this.setState(prev => ({ hasError: false, retryCount: prev.retryCount + 1 }));
  };

  render() {
    if (this.state.hasError) {
      return (
        <div ref={this.errorRef} tabIndex={-1} role="alert" className="rounded-xl border border-warning/20 bg-warning/5 p-6 space-y-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="h-5 w-5 text-warning flex-shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-medium text-content-primary">
                Some billing data is temporarily unavailable
              </h3>
              <p className="text-xs text-content-secondary mt-1">
                Your subscription is active and plan limits are unaffected. We&apos;re working on restoring full billing details.
              </p>
              {this.state.retryCount < 3 && (
                <p className="text-[10px] text-content-quaternary mt-1.5">Retrying automatically...</p>
              )}
              {this.state.retryCount >= 3 && (
                <p className="text-[10px] text-content-quaternary mt-1.5">Automatic recovery unsuccessful.</p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Button variant="secondary" size="sm" onClick={this.handleRetry}>
              <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
              Retry
            </Button>
            {this.props.stripePortalUrl && (
              <a
                href={this.props.stripePortalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs text-accent hover:text-accent/80 transition-colors"
              >
                Manage in Stripe <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
