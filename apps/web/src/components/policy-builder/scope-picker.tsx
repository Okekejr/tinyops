'use client';

import { useState } from 'react';
import { cn } from '@/lib/utils';

interface ScopePickerProps {
  repos: string[];
  onChange: (repos: string[]) => void;
}

export function ScopePicker({ repos, onChange }: ScopePickerProps) {
  const [mode, setMode] = useState<'all' | 'specific'>(repos.length > 0 ? 'specific' : 'all');
  const [repoInput, setRepoInput] = useState('');
  const [repoError, setRepoError] = useState('');

  const handleModeChange = (newMode: 'all' | 'specific') => {
    setMode(newMode);
    if (newMode === 'all') onChange([]);
  };

  const addRepo = () => {
    const trimmed = repoInput.trim();
    if (!trimmed) return;
    if (repos.includes(trimmed)) {
      setRepoError('This repository is already added');
      return;
    }
    if (!/^[^/\s]+\/[^/\s]+$/.test(trimmed)) {
      setRepoError('Must be in owner/repo format (e.g. acme/api)');
      return;
    }
    setRepoError('');
    onChange([...repos, trimmed]);
    setRepoInput('');
  };

  const removeRepo = (repo: string) => {
    onChange(repos.filter((r) => r !== repo));
  };

  return (
    <div>
      <p className="text-xs font-medium text-content-secondary mb-3">Scope</p>
      <div className="flex gap-2 mb-4" role="radiogroup" aria-label="Policy scope">
        {(['all', 'specific'] as const).map((m) => (
          <button
            key={m}
            role="radio"
            aria-checked={mode === m}
            onClick={() => handleModeChange(m)}
            className={cn(
              'rounded-lg px-4 py-2 text-sm transition-colors',
              mode === m
                ? 'bg-accent/10 text-accent font-medium border border-accent/30'
                : 'bg-surface-secondary text-content-secondary border border-edge hover:border-edge-secondary',
            )}
          >
            {m === 'all' ? 'All repositories' : 'Specific repositories'}
          </button>
        ))}
      </div>

      {mode === 'specific' && (
        <div>
          <div className="flex gap-2 mb-1">
            <input
              type="text"
              placeholder="owner/repo"
              value={repoInput}
              onChange={(e) => { setRepoInput(e.target.value); setRepoError(''); }}
              onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addRepo())}
              className="flex-1 h-9 px-3 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
            />
            <button
              onClick={addRepo}
              className="h-9 px-4 rounded-lg bg-surface-tertiary text-xs text-content-secondary hover:bg-surface-secondary transition-colors"
            >
              Add
            </button>
          </div>
          <p className="text-2xs text-content-tertiary mt-1">
            Format: owner/repo — e.g. acme/api
          </p>
          {repoError && (
            <p className="text-2xs text-danger mt-1" role="alert">{repoError}</p>
          )}
          {repos.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mt-3">
              {repos.map((repo) => (
                <span
                  key={repo}
                  className="inline-flex items-center gap-1.5 rounded-full bg-surface-tertiary px-2.5 py-1 text-2xs text-content-secondary"
                >
                  {repo}
                  <button onClick={() => removeRepo(repo)} className="text-content-tertiary hover:text-danger transition-colors">
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
