'use client';

import { motion } from 'framer-motion';
import { RepoPickerCombobox } from './repo-picker';

const providers = ['github', 'vercel', 'supabase', 'slack'];

const operators = [
  { value: 'gt', label: '> greater than' },
  { value: 'lt', label: '< less than' },
  { value: 'eq', label: '= equals' },
  { value: 'gte', label: '>= at least' },
  { value: 'lte', label: '<= at most' },
  { value: 'contains', label: 'contains' },
  { value: 'not_contains', label: 'does not contain' },
  { value: 'matches', label: 'matches pattern' },
  { value: 'none_match', label: 'none match' },
  { value: 'any_match', label: 'any match' },
  { value: 'is_empty', label: 'is empty' },
  { value: 'is_not_empty', label: 'is not empty' },
];

interface ConditionEditorProps {
  condition: {
    provider: string;
    check: string;
    operator: string;
    value: string;
    repo?: string;
  };
  onChange: (condition: { provider: string; check: string; operator: string; value: string; repo?: string }) => void;
  onSkip: () => void;
}

const inputClass =
  'w-full h-9 px-3 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all';

export function ConditionEditor({ condition, onChange, onSkip }: ConditionEditorProps) {
  const noValue = ['is_empty', 'is_not_empty'].includes(condition.operator);
  const isGitHub = condition.provider === 'github';

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-5">
      <div className="flex items-center justify-between">
        <p className="text-xs text-content-tertiary">Conditions are optional. Skip if you want the action to always run.</p>
        <button onClick={onSkip} className="text-xs text-accent hover:text-accent-muted transition-colors">
          Skip condition
        </button>
      </div>

      <div className={`grid gap-4 ${isGitHub ? 'grid-cols-3' : 'grid-cols-2'}`}>
        <div className="space-y-2">
          <label className="text-xs font-medium text-content-secondary">Provider</label>
          <select
            value={condition.provider}
            onChange={(e) => onChange({ ...condition, provider: e.target.value, check: '', repo: undefined })}
            className={inputClass}
          >
            <option value="">Select provider...</option>
            {providers.map((p) => (
              <option key={p} value={p}>{p.charAt(0).toUpperCase() + p.slice(1)}</option>
            ))}
          </select>
        </div>

        {isGitHub && (
          <div className="space-y-2">
            <label className="text-xs font-medium text-content-secondary">Repository</label>
            <RepoPickerCombobox
              value={condition.repo ?? ''}
              onChange={(repo) => onChange({ ...condition, repo, check: '' })}
            />
          </div>
        )}

        <div className="space-y-2">
          <label className="text-xs font-medium text-content-secondary">Check</label>
          <input
            type="text"
            placeholder="e.g. billing.mtd"
            value={condition.check}
            onChange={(e) => onChange({ ...condition, check: e.target.value })}
            className={inputClass}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <label className="text-xs font-medium text-content-secondary">Operator</label>
          <select
            value={condition.operator}
            onChange={(e) => onChange({ ...condition, operator: e.target.value })}
            className={inputClass}
          >
            <option value="">Select operator...</option>
            {operators.map((op) => (
              <option key={op.value} value={op.value}>{op.label}</option>
            ))}
          </select>
        </div>

        {!noValue && (
          <div className="space-y-2">
            <label className="text-xs font-medium text-content-secondary">Value</label>
            <input
              type="text"
              placeholder="e.g. 50"
              value={condition.value}
              onChange={(e) => onChange({ ...condition, value: e.target.value })}
              className={inputClass}
            />
          </div>
        )}
      </div>
    </motion.div>
  );
}
