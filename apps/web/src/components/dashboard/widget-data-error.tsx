'use client';

import { InlineError } from '@/components/ui/inline-error';

interface WidgetDataErrorProps {
  label: string;
  onRetry?: () => void;
  retrying?: boolean;
}

export function WidgetDataError({ label, onRetry, retrying }: WidgetDataErrorProps) {
  return (
    <InlineError
      message={`Couldn't load ${label}`}
      onRetry={onRetry}
      retrying={retrying}
      compact
    />
  );
}
