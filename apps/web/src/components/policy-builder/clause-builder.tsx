'use client';

import { Plus, X } from 'lucide-react';
import { cn } from '@/lib/utils';

interface Clause {
  provider: string;
  check: string;
  operator: string;
  value: string;
}

interface ClauseBuilderProps {
  logic: 'and' | 'or';
  conditions: Clause[];
  onLogicChange: (logic: 'and' | 'or') => void;
  onConditionsChange: (conditions: Clause[]) => void;
}

const PROVIDERS = ['github', 'vercel'];

const CHECKS: Record<string, { name: string; label: string }[]> = {
  github: [
    { name: 'pr.files', label: 'PR files' },
    { name: 'pr.labels', label: 'PR labels' },
    { name: 'pr.review_status', label: 'Review status' },
    { name: 'pr.lines_changed', label: 'Lines changed' },
    { name: 'pr.age', label: 'PR age (days)' },
    { name: 'repo.open_prs', label: 'Open PRs' },
  ],
  vercel: [
    { name: 'billing.mtd', label: 'Monthly spend' },
    { name: 'billing.projected', label: 'Projected spend' },
  ],
};

const OPERATORS = [
  { value: 'gt', label: '>' },
  { value: 'lt', label: '<' },
  { value: 'eq', label: '=' },
  { value: 'gte', label: '>=' },
  { value: 'lte', label: '<=' },
  { value: 'contains', label: 'contains' },
  { value: 'not_contains', label: 'not contains' },
  { value: 'any_match', label: 'any match' },
  { value: 'none_match', label: 'none match' },
  { value: 'is_empty', label: 'is empty' },
  { value: 'is_not_empty', label: 'is not empty' },
];

const selectClass = 'h-9 px-2 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all';
const inputClass = 'h-9 px-3 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all';

export function ClauseBuilder({ logic, conditions, onLogicChange, onConditionsChange }: ClauseBuilderProps) {
  const updateCondition = (index: number, field: keyof Clause, value: string) => {
    const updated = [...conditions];
    updated[index] = { ...updated[index], [field]: value };
    if (field === 'provider') {
      updated[index].check = '';
      updated[index].operator = '';
      updated[index].value = '';
    }
    onConditionsChange(updated);
  };

  const addCondition = () => {
    onConditionsChange([...conditions, { provider: 'github', check: '', operator: '', value: '' }]);
  };

  const removeCondition = (index: number) => {
    if (conditions.length <= 1) return;
    onConditionsChange(conditions.filter((_, i) => i !== index));
  };

  return (
    <div>
      <p className="text-xs font-medium text-content-secondary mb-3">Conditions</p>
      <div className="space-y-2">
        {conditions.map((clause, index) => (
          <div key={index}>
            {index > 0 && (
              <div className="flex items-center gap-2 my-2">
                <div className="h-px flex-1 bg-edge" />
                <div className="flex gap-1" role="radiogroup" aria-label="Logic operator">
                  {(['and', 'or'] as const).map((l) => (
                    <button
                      key={l}
                      role="radio"
                      aria-checked={logic === l}
                      onClick={() => onLogicChange(l)}
                      className={cn(
                        'rounded px-2 py-0.5 text-2xs font-medium uppercase transition-colors',
                        logic === l ? 'bg-accent/10 text-accent' : 'text-content-tertiary hover:text-content-secondary',
                      )}
                    >
                      {l}
                    </button>
                  ))}
                </div>
                <div className="h-px flex-1 bg-edge" />
              </div>
            )}
            <div className="flex items-center gap-2">
              <select
                value={clause.provider}
                onChange={(e) => updateCondition(index, 'provider', e.target.value)}
                className={cn(selectClass, 'w-24')}
              >
                {PROVIDERS.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
              <select
                value={clause.check}
                onChange={(e) => updateCondition(index, 'check', e.target.value)}
                className={cn(selectClass, 'flex-1')}
              >
                <option value="">Select check...</option>
                {(CHECKS[clause.provider] ?? []).map((c) => (
                  <option key={c.name} value={c.name}>{c.label}</option>
                ))}
              </select>
              <select
                value={clause.operator}
                onChange={(e) => updateCondition(index, 'operator', e.target.value)}
                className={cn(selectClass, 'w-32')}
              >
                <option value="">Op...</option>
                {OPERATORS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
              {!['is_empty', 'is_not_empty'].includes(clause.operator) && (
                <input
                  type="text"
                  value={clause.value}
                  onChange={(e) => updateCondition(index, 'value', e.target.value)}
                  placeholder="value"
                  className={cn(inputClass, 'w-28')}
                />
              )}
              {conditions.length > 1 && (
                <button
                  onClick={() => removeCondition(index)}
                  className="flex h-9 w-9 items-center justify-center rounded-lg hover:bg-danger/10 text-content-tertiary hover:text-danger transition-colors"
                  aria-label="Remove condition"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
      <button
        onClick={addCondition}
        className="mt-3 flex items-center gap-1.5 text-xs text-accent hover:text-accent-muted transition-colors"
      >
        <Plus className="h-3.5 w-3.5" /> Add condition
      </button>
    </div>
  );
}
