'use client';

import { useState, useRef } from 'react';
import { Plus, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { getOperatorsForCheck, CHECK_CATEGORIES, VALUE_HINTS, isGlobOperator } from '@tinyops/shared';
import { PatternInput } from '@/components/ui/pattern-input';
import { CHECK_LABELS, OPERATOR_LABELS } from '@/lib/policy-labels';
import { Tooltip } from '@/components/ui/tooltip';
import { Info } from 'lucide-react';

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
    { name: 'pr.files', label: CHECK_LABELS['pr.files']?.label ?? 'PR files' },
    { name: 'pr.labels', label: CHECK_LABELS['pr.labels']?.label ?? 'PR labels' },
    { name: 'pr.review_status', label: CHECK_LABELS['pr.review_status']?.label ?? 'Review status' },
    { name: 'pr.lines_changed', label: CHECK_LABELS['pr.lines_changed']?.label ?? 'Lines changed' },
    { name: 'pr.age', label: CHECK_LABELS['pr.age']?.label ?? 'PR age (days)' },
    { name: 'repo.open_prs', label: CHECK_LABELS['repo.open_prs']?.label ?? 'Open PRs' },
  ],
  vercel: [
    { name: 'billing.mtd', label: CHECK_LABELS['billing.mtd']?.label ?? 'Monthly spend' },
    { name: 'billing.projected', label: CHECK_LABELS['billing.projected']?.label ?? 'Projected spend' },
  ],
};

const ALL_OPERATORS_LIST = [
  { value: 'gt', label: OPERATOR_LABELS['gt']?.label ?? '>' },
  { value: 'lt', label: OPERATOR_LABELS['lt']?.label ?? '<' },
  { value: 'eq', label: OPERATOR_LABELS['eq']?.label ?? '=' },
  { value: 'gte', label: OPERATOR_LABELS['gte']?.label ?? '>=' },
  { value: 'lte', label: OPERATOR_LABELS['lte']?.label ?? '<=' },
  { value: 'contains', label: OPERATOR_LABELS['contains']?.label ?? 'contains' },
  { value: 'not_contains', label: OPERATOR_LABELS['not_contains']?.label ?? 'not contains' },
  { value: 'matches', label: OPERATOR_LABELS['matches']?.label ?? 'matches' },
  { value: 'any_match', label: OPERATOR_LABELS['any_match']?.label ?? 'any match' },
  { value: 'none_match', label: OPERATOR_LABELS['none_match']?.label ?? 'none match' },
  { value: 'is_empty', label: OPERATOR_LABELS['is_empty']?.label ?? 'is empty' },
  { value: 'is_not_empty', label: OPERATOR_LABELS['is_not_empty']?.label ?? 'is not empty' },
];

const MAX_CONDITIONS = 50;
const WARN_THRESHOLD = 40;

const selectClass = 'h-9 px-2 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all';
const inputClass = 'h-9 px-3 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all';

export function ClauseBuilder({ logic, conditions, onLogicChange, onConditionsChange }: ClauseBuilderProps) {
  const [errors, setErrors] = useState<Record<number, string>>({});
  const operatorRefs = useRef<Record<number, HTMLSelectElement | null>>({});

  const updateCondition = (index: number, field: keyof Clause, value: string) => {
    const updated = [...conditions];
    updated[index] = { ...updated[index], [field]: value };
    if (field === 'provider') {
      updated[index].check = '';
      updated[index].operator = '';
      updated[index].value = '';
    }
    if (field === 'check') {
      const validOps = value ? getOperatorsForCheck(value) : [];
      if (updated[index].operator && !validOps.includes(updated[index].operator)) {
        updated[index].operator = '';
        updated[index].value = '';
        requestAnimationFrame(() => operatorRefs.current[index]?.focus());
      }
    }
    onConditionsChange(updated);
  };

  const addCondition = () => {
    if (conditions.length >= MAX_CONDITIONS) return;
    onConditionsChange([...conditions, { provider: 'github', check: '', operator: '', value: '' }]);
  };

  const removeCondition = (index: number) => {
    if (conditions.length <= 1) return;
    onConditionsChange(conditions.filter((_, i) => i !== index));
  };

  const validateValue = (index: number, clause: Clause) => {
    if (['is_empty', 'is_not_empty'].includes(clause.operator)) {
      setErrors((prev) => ({ ...prev, [index]: '' }));
      return;
    }
    const category = CHECK_CATEGORIES[clause.check];
    if (category === 'numeric' && clause.value && isNaN(Number(clause.value))) {
      setErrors((prev) => ({ ...prev, [index]: 'Value must be a number' }));
      return;
    }
    setErrors((prev) => ({ ...prev, [index]: '' }));
  };

  return (
    <div>
      <p className="text-xs font-medium text-content-secondary mb-3">Conditions</p>
      <div className="space-y-2">
        {conditions.map((clause, index) => {
          const validOperators = clause.check
            ? getOperatorsForCheck(clause.check)
            : ALL_OPERATORS_LIST.map((o) => o.value);
          const filteredOperators = ALL_OPERATORS_LIST.filter((o) => validOperators.includes(o.value));
          const isNumeric = CHECK_CATEGORIES[clause.check] === 'numeric';

          return (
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
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                <select
                  value={clause.provider}
                  onChange={(e) => updateCondition(index, 'provider', e.target.value)}
                  className={cn(selectClass, 'w-full sm:w-24')}
                  aria-label="Condition provider"
                >
                  {PROVIDERS.map((p) => (
                    <option key={p} value={p}>{p}</option>
                  ))}
                </select>
                <select
                  value={clause.check}
                  onChange={(e) => updateCondition(index, 'check', e.target.value)}
                  className={cn(selectClass, 'w-full sm:flex-1')}
                  aria-label="Check type"
                >
                  <option value="">Select check...</option>
                  {(CHECKS[clause.provider] ?? []).map((c) => (
                    <option key={c.name} value={c.name}>{c.label}</option>
                  ))}
                </select>
                {clause.check && CHECK_LABELS[clause.check] && (
                  <Tooltip content={`${CHECK_LABELS[clause.check].description}. ${CHECK_LABELS[clause.check].example}`} side="right">
                    <span className="shrink-0 text-content-tertiary hover:text-content-secondary cursor-help">
                      <Info className="h-3.5 w-3.5" />
                    </span>
                  </Tooltip>
                )}
                <select
                  ref={(el) => { operatorRefs.current[index] = el; }}
                  value={clause.operator}
                  onChange={(e) => updateCondition(index, 'operator', e.target.value)}
                  className={cn(selectClass, 'w-full sm:w-32')}
                  aria-label="Operator"
                >
                  <option value="">Op...</option>
                  {filteredOperators.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
                {!['is_empty', 'is_not_empty'].includes(clause.operator) && !isGlobOperator(clause.operator) && (
                  <input
                    type="text"
                    inputMode={isNumeric ? 'numeric' : undefined}
                    pattern={isNumeric ? '[0-9]*' : undefined}
                    value={clause.value}
                    onChange={(e) => updateCondition(index, 'value', e.target.value)}
                    onBlur={() => validateValue(index, clause)}
                    placeholder={VALUE_HINTS[clause.check] ?? 'value'}
                    className={cn(inputClass, 'w-full sm:w-28')}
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
              {isGlobOperator(clause.operator) && (
                <div className="w-full mt-1.5">
                  <PatternInput
                    value={clause.value ?? ''}
                    onChange={(val) => updateCondition(index, 'value', val)}
                    onBlur={() => validateValue(index, clause)}
                  />
                </div>
              )}
              {errors[index] && (
                <p className="text-2xs text-danger mt-1" role="alert">{errors[index]}</p>
              )}
              {clause.check && !['is_empty', 'is_not_empty'].includes(clause.operator) && !isGlobOperator(clause.operator) && (
                <p className="text-2xs text-content-tertiary mt-1">
                  {isNumeric ? 'Enter a number' : 'Enter a value'}
                </p>
              )}
            </div>
          );
        })}
      </div>
      <div className="mt-3 flex items-center">
        <button
          onClick={conditions.length >= MAX_CONDITIONS ? undefined : addCondition}
          aria-disabled={conditions.length >= MAX_CONDITIONS}
          aria-describedby={conditions.length >= MAX_CONDITIONS ? 'condition-limit-hint' : undefined}
          className={cn(
            'flex items-center gap-1.5 text-xs transition-colors',
            conditions.length >= MAX_CONDITIONS
              ? 'text-content-tertiary cursor-not-allowed'
              : 'text-accent hover:text-accent-muted',
          )}
        >
          <Plus className="h-3.5 w-3.5" /> Add condition
        </button>
        {conditions.length >= WARN_THRESHOLD && (
          <span
            className={cn(
              'text-2xs ml-2',
              conditions.length >= MAX_CONDITIONS ? 'text-warning' : 'text-content-tertiary',
            )}
          >
            {conditions.length} / {MAX_CONDITIONS} conditions
          </span>
        )}
        {(conditions.length === WARN_THRESHOLD || conditions.length === MAX_CONDITIONS) && (
          <span className="sr-only" aria-live="polite">
            {conditions.length === MAX_CONDITIONS
              ? `Maximum ${MAX_CONDITIONS} conditions reached`
              : `${MAX_CONDITIONS - conditions.length} conditions remaining`}
          </span>
        )}
      </div>
      {conditions.length >= MAX_CONDITIONS && (
        <p id="condition-limit-hint" className="text-2xs text-content-tertiary mt-1">
          You&apos;ve reached the maximum. To add more logic, create a second policy and combine them.
        </p>
      )}
    </div>
  );
}
