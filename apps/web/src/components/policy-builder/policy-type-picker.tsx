'use client';

import { GitPullRequest, Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ConditionSyntax } from '@/components/policies/condition-syntax';
import { EnforcementBadge } from '@/components/ui/enforcement-badge';
import type { PolicyTemplate, PolicyConditionGroup } from '@tinyops/shared';

interface PolicyTypePickerProps {
  value: string;
  onChange: (type: string) => void;
  templates: PolicyTemplate[];
  onSelectTemplate: (template: PolicyTemplate) => void;
  templateBanner?: string;
  onClearTemplate?: () => void;
}

export function PolicyTypePicker({
  value,
  onChange,
  templates,
  onSelectTemplate,
  templateBanner,
  onClearTemplate,
}: PolicyTypePickerProps) {
  const active = value === 'pr';

  return (
    <div>
      {templateBanner && (
        <div className="flex items-center justify-between rounded-lg bg-accent/5 border border-accent/20 px-3 py-2 mb-4 text-xs">
          <span className="text-content-secondary">{templateBanner}</span>
          {onClearTemplate && (
            <button
              onClick={onClearTemplate}
              className="text-accent hover:text-accent-muted transition-colors ml-2"
            >
              Clear and start blank
            </button>
          )}
        </div>
      )}

      <p className="text-xs font-medium text-content-secondary mb-3">Policy Type</p>

      <button
        role="radio"
        aria-checked={active}
        onClick={() => onChange('pr')}
        className={cn(
          'w-full flex items-center gap-4 rounded-xl border p-4 text-left transition-all mb-3',
          active
            ? 'border-accent bg-accent/5'
            : 'border-edge hover:border-edge-secondary hover:bg-surface-secondary/30',
        )}
      >
        <GitPullRequest className={cn('h-6 w-6 shrink-0', active ? 'text-accent' : 'text-content-tertiary')} />
        <div className="flex-1">
          <span className={cn('text-sm font-medium', active ? 'text-content-primary' : 'text-content-secondary')}>
            PR Policy
          </span>
          <p className="text-2xs text-content-tertiary mt-0.5">
            Require conditions on pull requests before they can merge.
          </p>
        </div>
        {active && (
          <div className="flex h-6 w-6 items-center justify-center rounded-full bg-accent">
            <Check className="h-3.5 w-3.5 text-surface-primary" />
          </div>
        )}
      </button>

      <p className="text-2xs text-content-tertiary mb-6">
        More policy types coming.{' '}
        <a
          href="https://github.com/Okekejr/tinyops/issues"
          target="_blank"
          rel="noopener noreferrer"
          className="text-accent hover:text-accent-muted transition-colors"
        >
          Interested in deploy gates or org-wide rules? Let us know.
        </a>
      </p>

      {templates.length > 0 && (
        <div>
          <p className="text-xs font-medium text-content-secondary mb-2">Start from a template</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {templates.filter((t) => t.type === value || value === '').map((t) => (
              <button
                key={t.id}
                onClick={() => onSelectTemplate(t)}
                className="flex flex-col rounded-xl border border-edge p-3 text-left hover:bg-surface-secondary/50 hover:border-edge-secondary transition-colors group"
              >
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-xs font-medium text-content-primary group-hover:text-accent transition-colors">{t.name}</span>
                  <EnforcementBadge level="advisory" />
                </div>
                <span className="text-2xs text-content-tertiary mb-2">{t.description}</span>
                <ConditionSyntax
                  conditions={t.conditions as PolicyConditionGroup}
                  mode="compact"
                  className="opacity-60"
                />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
