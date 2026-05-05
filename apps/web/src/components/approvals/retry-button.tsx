'use client';

import { RotateCcw, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface RetryButtonProps {
  isRetrying: boolean;
  onClick: () => void;
  size?: 'sm' | 'md';
}

export function RetryButton({ isRetrying, onClick, size = 'sm' }: RetryButtonProps) {
  return (
    <Button
      size={size}
      variant="ghost"
      disabled={isRetrying}
      className="transition-transform active:scale-[0.97]"
      onClick={onClick}
      aria-label={isRetrying ? 'Retrying action' : 'Retry failed action'}
    >
      {isRetrying ? (
        <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Retrying...</>
      ) : (
        <><RotateCcw className="h-3.5 w-3.5" /> Retry</>
      )}
    </Button>
  );
}
