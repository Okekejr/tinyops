'use client';

import { Kbd } from '@/components/ui/kbd';

export function ShortcutBar() {
  return (
    <div className="sticky bottom-0 bg-surface-primary/80 backdrop-blur-sm hidden sm:flex items-center justify-center gap-6 py-3 border-t border-edge mt-4">
      <span className="flex items-center gap-1.5 text-2xs text-content-tertiary">
        <Kbd>A</Kbd> approve
      </span>
      <span className="flex items-center gap-1.5 text-2xs text-content-tertiary">
        <Kbd>D</Kbd> deny
      </span>
      <span className="flex items-center gap-1.5 text-2xs text-content-tertiary">
        <Kbd>N</Kbd> next
      </span>
      <span className="flex items-center gap-1.5 text-2xs text-content-tertiary">
        <Kbd>P</Kbd> previous
      </span>
      <span className="flex items-center gap-1.5 text-2xs text-content-tertiary">
        <Kbd>?</Kbd> help
      </span>
    </div>
  );
}
