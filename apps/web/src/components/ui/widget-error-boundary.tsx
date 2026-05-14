'use client';

import { Component, type ErrorInfo, type ReactNode } from 'react';
import { InlineError } from '@/components/ui/inline-error';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
  onRetry?: () => void;
}

interface State {
  hasError: boolean;
}

export class WidgetErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[WidgetErrorBoundary]', error, info.componentStack);
  }

  private handleRetry = () => {
    this.setState({ hasError: false });
    this.props.onRetry?.();
  };

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) return this.props.fallback;
      return (
        <InlineError
          message="Something went wrong in this section"
          onRetry={this.handleRetry}
          compact
        />
      );
    }
    return this.props.children;
  }
}
