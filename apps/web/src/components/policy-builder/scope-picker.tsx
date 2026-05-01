'use client';

import { useState, useRef, useEffect } from 'react';
import { X, Search, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useGitHubRepos } from '@/hooks/use-github-repos';

interface ScopePickerProps {
  repos: string[];
  onChange: (repos: string[]) => void;
  isTemplate?: boolean;
}

export function ScopePicker({ repos, onChange, isTemplate = false }: ScopePickerProps) {
  const [mode, setMode] = useState<'all' | 'specific'>(
    isTemplate && repos.length === 0 ? 'all' : repos.length > 0 ? 'specific' : 'specific',
  );
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [manualInput, setManualInput] = useState('');
  const [manualError, setManualError] = useState('');
  const dropdownRef = useRef<HTMLDivElement>(null);

  const { repos: githubRepos, isLoading, search, setSearch, error: repoError } = useGitHubRepos();

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleModeChange = (newMode: 'all' | 'specific') => {
    setMode(newMode);
    if (newMode === 'all') onChange([]);
  };

  const toggleRepo = (fullName: string) => {
    if (repos.includes(fullName)) {
      onChange(repos.filter((r) => r !== fullName));
    } else {
      onChange([...repos, fullName]);
    }
  };

  const removeRepo = (repo: string) => {
    onChange(repos.filter((r) => r !== repo));
  };

  const addManual = () => {
    const trimmed = manualInput.trim();
    if (!trimmed) return;
    if (repos.includes(trimmed)) { setManualError('Already added'); return; }
    if (!/^[^/\s]+\/[^/\s]+$/.test(trimmed)) { setManualError('Must be owner/repo format'); return; }
    setManualError('');
    onChange([...repos, trimmed]);
    setManualInput('');
  };

  const availableRepos = githubRepos.filter((r) => !repos.includes(r.fullName));

  return (
    <div>
      <p className="text-xs font-medium text-content-secondary mb-2">Scope</p>

      {mode === 'specific' && !isTemplate && (
        <p className="text-2xs text-content-tertiary mb-3">
          We recommend starting with one or two repos to see how your policy works before expanding.
        </p>
      )}

      <div className="flex gap-2 mb-4" role="radiogroup" aria-label="Policy scope">
        <button
          role="radio"
          aria-checked={mode === 'all'}
          onClick={() => handleModeChange('all')}
          className={cn(
            'rounded-lg px-4 py-2 text-sm transition-colors',
            mode === 'all'
              ? 'bg-accent/10 text-accent font-medium border border-accent/30'
              : 'bg-surface-secondary text-content-secondary border border-edge hover:border-edge-secondary',
          )}
        >
          All repositories
        </button>
        <button
          role="radio"
          aria-checked={mode === 'specific'}
          onClick={() => handleModeChange('specific')}
          className={cn(
            'rounded-lg px-4 py-2 text-sm transition-colors',
            mode === 'specific'
              ? 'bg-accent/10 text-accent font-medium border border-accent/30'
              : 'bg-surface-secondary text-content-secondary border border-edge hover:border-edge-secondary',
          )}
        >
          Specific repositories
        </button>
      </div>

      {mode === 'specific' && (
        <div>
          {/* GitHub Repo Picker */}
          <div className="relative" ref={dropdownRef}>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-content-tertiary" />
              <input
                type="text"
                placeholder="Search repos..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onFocus={() => setDropdownOpen(true)}
                className="w-full h-9 pl-9 pr-3 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
              />
              {isLoading && (
                <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-content-tertiary animate-spin" />
              )}
            </div>

            {dropdownOpen && (
              <div className="absolute z-30 w-full mt-1 rounded-lg border border-edge bg-surface-elevated shadow-lg max-h-48 overflow-y-auto">
                {repoError ? (
                  <div className="px-3 py-4 text-center">
                    <p className="text-2xs text-danger">{repoError.message}</p>
                    <p className="text-2xs text-content-tertiary mt-1">Use manual entry below as a fallback.</p>
                  </div>
                ) : availableRepos.length === 0 && !isLoading ? (
                  <p className="px-3 py-4 text-2xs text-content-tertiary text-center">
                    {search ? 'No matching repos found' : 'All repos already selected'}
                  </p>
                ) : (
                  availableRepos.slice(0, 20).map((repo) => (
                    <button
                      key={repo.id}
                      onClick={() => { toggleRepo(repo.fullName); setDropdownOpen(false); setSearch(''); }}
                      className="flex items-center gap-2 w-full px-3 py-2 text-left text-xs hover:bg-surface-secondary transition-colors"
                    >
                      <span className="text-content-primary">{repo.fullName}</span>
                      {repo.private && (
                        <span className="text-2xs text-content-tertiary bg-surface-tertiary rounded px-1">private</span>
                      )}
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Manual fallback */}
          <div className="flex gap-2 mt-2">
            <input
              type="text"
              placeholder="or type owner/repo manually"
              value={manualInput}
              onChange={(e) => { setManualInput(e.target.value); setManualError(''); }}
              onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addManual())}
              className="flex-1 h-8 px-3 rounded-lg bg-surface-secondary/50 border border-edge/50 text-2xs text-content-secondary placeholder:text-content-tertiary focus:outline-none focus:ring-1 focus:ring-accent/20 transition-all"
            />
            <button
              onClick={addManual}
              className="h-8 px-3 rounded-lg bg-surface-tertiary text-2xs text-content-secondary hover:bg-surface-secondary transition-colors"
            >
              Add
            </button>
          </div>
          {manualError && (
            <p className="text-2xs text-danger mt-1" role="alert">{manualError}</p>
          )}

          {/* Selected repos */}
          {repos.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mt-3">
              {repos.map((repo) => (
                <span
                  key={repo}
                  className="inline-flex items-center gap-1.5 rounded-full bg-surface-tertiary px-2.5 py-1 text-2xs text-content-secondary"
                >
                  {repo}
                  <button onClick={() => removeRepo(repo)} className="text-content-tertiary hover:text-danger transition-colors">
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          {mode === 'specific' && (
            <button
              onClick={() => handleModeChange('all')}
              className="text-2xs text-accent hover:text-accent-muted transition-colors mt-2"
            >
              Apply to all repos instead
            </button>
          )}
        </div>
      )}
    </div>
  );
}
