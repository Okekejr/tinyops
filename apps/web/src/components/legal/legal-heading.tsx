'use client';

import { Link2, Check } from 'lucide-react';
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard';

interface LegalHeadingProps {
  id: string;
  number?: string;
  level: 2 | 3;
  children: React.ReactNode;
}

export function LegalHeading({ id, number, level, children }: LegalHeadingProps) {
  const { copy, copied } = useCopyToClipboard();
  const Tag = level === 2 ? 'h2' : 'h3';

  const headingClass =
    level === 2
      ? 'text-title font-semibold text-text-primary'
      : 'text-subheading font-medium text-text-primary';

  function handleCopy() {
    const url = `${window.location.origin}${window.location.pathname}#${id}`;
    copy(url);
  }

  return (
    <Tag id={id} className={`group flex items-center gap-2 ${headingClass}`} style={{ scrollMarginTop: '7rem' }}>
      {number && (
        <span className="font-mono text-caption text-accent/60">{number}</span>
      )}
      <span>{children}</span>
      <button
        onClick={handleCopy}
        aria-label={`Copy link to ${typeof children === 'string' ? children : 'section'}`}
        className="opacity-0 group-hover:opacity-50 focus-visible:opacity-50 transition-opacity duration-[var(--duration-micro)] p-1 -ml-1 rounded-sm focus-visible:shadow-ring"
      >
        {copied ? (
          <Check className="w-4 h-4 text-success" />
        ) : (
          <Link2 className="w-4 h-4" />
        )}
        <span className="sr-only" aria-live="polite">
          {copied ? 'Link copied' : ''}
        </span>
      </button>
    </Tag>
  );
}
