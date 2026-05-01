'use client';

import { useState, useMemo, useEffect, useCallback } from 'react';
import { Tooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { ENFORCEMENT_LABELS } from '@/lib/policy-labels';
import type { Policy } from '@tinyops/shared';

interface EnforcementHeatmapProps {
  policies: Policy[];
  allRepos: string[];
}

type SortBy = 'name' | 'coverage';

function getCellLevel(policy: Policy, repo: string): string | null {
  const repos = policy.repos as string[];
  if (!policy.isActive) return null;
  if (repos.length === 0 || repos.includes(repo)) return policy.enforcementLevel;
  return null;
}

const LEVEL_COLORS: Record<string, string> = {
  advisory: 'bg-accent/8',
  warn: 'bg-accent/25',
  block: 'bg-accent/50',
};

export function EnforcementHeatmap({ policies, allRepos }: EnforcementHeatmapProps) {
  const activePolicies = useMemo(
    () => policies.filter((p) => p.isActive),
    [policies],
  );

  const [showUncoveredOnly, setShowUncoveredOnly] = useState(false);
  const [sortBy, setSortBy] = useState<SortBy>('name');
  const [focusedCell, setFocusedCell] = useState<[number, number]>([0, 0]);

  const reposCoverage = useMemo(() => {
    return allRepos.map((repo) => {
      const coverageCount = activePolicies.filter((p) => getCellLevel(p, repo) !== null).length;
      return { repo, coverageCount };
    });
  }, [allRepos, activePolicies]);

  const displayRepos = useMemo(() => {
    let repos = showUncoveredOnly
      ? reposCoverage.filter((r) => r.coverageCount < activePolicies.length)
      : reposCoverage;

    if (sortBy === 'coverage') {
      repos = [...repos].sort((a, b) => a.coverageCount - b.coverageCount);
    } else {
      repos = [...repos].sort((a, b) => a.repo.localeCompare(b.repo));
    }
    return repos;
  }, [reposCoverage, showUncoveredOnly, sortBy, activePolicies.length]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    const [row, col] = focusedCell;
    const maxRow = displayRepos.length - 1;
    const maxCol = activePolicies.length - 1;

    switch (e.key) {
      case 'ArrowUp': e.preventDefault(); setFocusedCell([Math.max(0, row - 1), col]); break;
      case 'ArrowDown': e.preventDefault(); setFocusedCell([Math.min(maxRow, row + 1), col]); break;
      case 'ArrowLeft': e.preventDefault(); setFocusedCell([row, Math.max(0, col - 1)]); break;
      case 'ArrowRight': e.preventDefault(); setFocusedCell([row, Math.min(maxCol, col + 1)]); break;
    }
  }, [focusedCell, displayRepos.length, activePolicies.length]);

  if (activePolicies.length === 0) {
    return (
      <div className="text-center py-12">
        <p className="text-sm text-content-secondary">No active policies</p>
        <p className="text-xs text-content-tertiary mt-1">Create and activate policies to see coverage.</p>
      </div>
    );
  }

  if (allRepos.length === 0) {
    return (
      <div className="text-center py-12">
        <p className="text-sm text-content-secondary">No repos found</p>
        <p className="text-xs text-content-tertiary mt-1">Connect GitHub to see your repos here.</p>
      </div>
    );
  }

  return (
    <div>
      {/* Controls */}
      <div className="flex items-center justify-between mb-4">
        <label className="flex items-center gap-2 text-2xs text-content-secondary cursor-pointer">
          <input
            type="checkbox"
            checked={showUncoveredOnly}
            onChange={(e) => setShowUncoveredOnly(e.target.checked)}
            className="rounded"
          />
          Show uncovered only
        </label>
        <div className="flex items-center gap-2 text-2xs text-content-tertiary">
          Sort by:
          <button
            onClick={() => setSortBy('name')}
            className={cn('transition-colors', sortBy === 'name' ? 'text-accent font-medium' : 'hover:text-content-secondary')}
          >
            Name
          </button>
          <span>|</span>
          <button
            onClick={() => setSortBy('coverage')}
            className={cn('transition-colors', sortBy === 'coverage' ? 'text-accent font-medium' : 'hover:text-content-secondary')}
          >
            Coverage
          </button>
        </div>
      </div>

      {/* Heat Map Grid */}
      <div className="overflow-x-auto -mx-2 px-2" onKeyDown={handleKeyDown}>
        <div role="grid" aria-label="Enforcement coverage map" className="min-w-max">
          {/* Header Row */}
          <div role="row" className="flex">
            <div className="w-40 shrink-0 sticky left-0 z-10 bg-surface-primary" />
            {activePolicies.map((p) => (
              <div
                key={p.id}
                role="columnheader"
                className="w-20 shrink-0 px-1 py-2 text-center"
              >
                <span className="text-2xs text-content-tertiary font-medium truncate block" title={p.name}>
                  {p.name.length > 10 ? p.name.slice(0, 9) + '...' : p.name}
                </span>
              </div>
            ))}
          </div>

          {/* Data Rows */}
          {displayRepos.map(({ repo }, rowIdx) => (
            <div key={repo} role="row" className="flex border-t border-edge/30">
              <div className="w-40 shrink-0 sticky left-0 z-10 bg-surface-primary flex items-center px-2 py-1.5">
                <span className="text-2xs text-content-secondary truncate" title={repo}>{repo}</span>
              </div>
              {activePolicies.map((policy, colIdx) => {
                const level = getCellLevel(policy, repo);
                const isFocused = focusedCell[0] === rowIdx && focusedCell[1] === colIdx;
                const label = level
                  ? `${policy.name} covers ${repo} at ${ENFORCEMENT_LABELS[level] ?? level} level`
                  : `${repo} not covered by ${policy.name}`;

                return (
                  <Tooltip key={policy.id} content={label}>
                    <div
                      role="gridcell"
                      tabIndex={isFocused ? 0 : -1}
                      aria-label={label}
                      className={cn(
                        'w-20 h-8 shrink-0 border border-edge/20 transition-colors cursor-default',
                        level ? LEVEL_COLORS[level] : 'bg-surface-secondary border-dashed',
                        isFocused && 'ring-2 ring-accent ring-offset-1 ring-offset-surface-primary',
                      )}
                      onFocus={() => setFocusedCell([rowIdx, colIdx])}
                    />
                  </Tooltip>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      {/* Legend */}
      <div className="flex items-center gap-4 mt-4 text-2xs text-content-tertiary">
        <span className="font-medium">Legend:</span>
        <div className="flex items-center gap-1.5">
          <div className="w-4 h-3 rounded bg-surface-secondary border border-dashed border-edge/40" />
          <span>No coverage</span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="w-4 h-3 rounded bg-accent/8" />
          <span>Observe</span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="w-4 h-3 rounded bg-accent/25" />
          <span>Warn</span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="w-4 h-3 rounded bg-accent/50" />
          <span>Require</span>
        </div>
      </div>
    </div>
  );
}
