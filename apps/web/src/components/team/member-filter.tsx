'use client';

import { useEffect, useRef } from 'react';
import { Search, X, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

interface MemberFilterProps {
  search: string;
  onSearchChange: (value: string) => void;
  roleFilter: string;
  onRoleFilterChange: (role: string) => void;
  totalCount: number;
  filteredCount: number;
  isSearching?: boolean;
}

const ROLE_CHIPS = [
  { value: 'all', label: 'All' },
  { value: 'owner', label: 'Owner' },
  { value: 'admin', label: 'Admin' },
  { value: 'member', label: 'Member' },
];

export function MemberFilter({
  search,
  onSearchChange,
  roleFilter,
  onRoleFilterChange,
  totalCount,
  filteredCount,
  isSearching,
}: MemberFilterProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const isDesktop = typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches;
    if (isDesktop) inputRef.current?.focus();
  }, []);

  const hasActiveFilter = search.length > 0 || roleFilter !== 'all';

  return (
    <div className="space-y-3 mb-4">
      <div className="flex items-center gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-content-tertiary pointer-events-none" />
          <input
            ref={inputRef}
            type="text"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search by name or email..."
            className="w-full h-9 pl-9 pr-3 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
          />
          {isSearching && (
            <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 animate-spin text-content-tertiary" />
          )}
          {search && !isSearching && (
            <button
              onClick={() => onSearchChange('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-content-tertiary hover:text-content-secondary"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2">
        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-surface-tertiary/50">
          {ROLE_CHIPS.map((chip) => (
            <button
              key={chip.value}
              onClick={() => onRoleFilterChange(chip.value)}
              className={cn(
                'px-3 py-1 text-2xs rounded-md transition-colors',
                roleFilter === chip.value
                  ? 'bg-surface-primary text-content-primary shadow-sm'
                  : 'text-content-tertiary hover:text-content-secondary',
              )}
            >
              {chip.label}
            </button>
          ))}
        </div>

        <span className="text-2xs text-content-tertiary ml-auto">
          {hasActiveFilter ? `Showing ${filteredCount} of ${totalCount}` : `${totalCount} members`}
        </span>

        {hasActiveFilter && (
          <button
            onClick={() => { onSearchChange(''); onRoleFilterChange('all'); }}
            className="text-2xs text-accent hover:underline"
          >
            Clear filters
          </button>
        )}
      </div>
    </div>
  );
}
