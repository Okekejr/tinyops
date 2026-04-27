'use client';

import { GitPullRequest, Rocket, Building2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { PolicyTemplate } from '@tinyops/shared';

const TYPES = [
  { value: 'pr', label: 'PR Policy', description: 'Require conditions on pull requests', icon: GitPullRequest },
  { value: 'deploy', label: 'Deploy Gate', description: 'Gate deployments with checks', icon: Rocket, comingSoon: true },
  { value: 'org', label: 'Org Rule', description: 'Organization-wide standards', icon: Building2, comingSoon: true },
] as const;

interface PolicyTypePickerProps {
  value: string;
  onChange: (type: string) => void;
  templates: PolicyTemplate[];
  onSelectTemplate: (template: PolicyTemplate) => void;
}

export function PolicyTypePicker({ value, onChange, templates, onSelectTemplate }: PolicyTypePickerProps) {
  return (
    <div>
      <p className="text-xs font-medium text-content-secondary mb-3">Policy Type</p>
      <div className="grid grid-cols-3 gap-3 mb-6" role="radiogroup" aria-label="Policy type">
        {TYPES.map((type) => {
          const active = value === type.value;
          const disabled = 'comingSoon' in type && type.comingSoon;
          return (
            <button
              key={type.value}
              role="radio"
              aria-checked={active}
              disabled={disabled}
              onClick={() => !disabled && onChange(type.value)}
              className={cn(
                'relative flex flex-col items-center gap-2 rounded-xl border p-4 text-center transition-all',
                disabled && 'opacity-40 cursor-not-allowed',
                active
                  ? 'border-accent bg-accent/5'
                  : 'border-edge hover:border-edge-secondary hover:bg-surface-secondary/30',
              )}
            >
              {disabled && (
                <span className="absolute -top-2 right-2 rounded-full bg-surface-tertiary px-2 py-0.5 text-2xs text-content-tertiary">
                  Coming soon
                </span>
              )}
              <type.icon className={cn('h-5 w-5', active ? 'text-accent' : 'text-content-tertiary')} />
              <span className={cn('text-sm font-medium', active ? 'text-content-primary' : 'text-content-secondary')}>
                {type.label}
              </span>
              <span className="text-2xs text-content-tertiary">{type.description}</span>
            </button>
          );
        })}
      </div>

      {templates.length > 0 && (
        <div>
          <p className="text-xs font-medium text-content-secondary mb-2">Popular Templates</p>
          <div className="grid grid-cols-2 gap-2">
            {templates.filter((t) => t.type === value || value === '').map((t) => (
              <button
                key={t.id}
                onClick={() => onSelectTemplate(t)}
                className="flex flex-col rounded-lg border border-edge p-3 text-left hover:bg-surface-secondary/50 hover:border-edge-secondary transition-colors"
              >
                <span className="text-xs font-medium text-content-primary">{t.name}</span>
                <span className="text-2xs text-content-tertiary mt-0.5">{t.description}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
