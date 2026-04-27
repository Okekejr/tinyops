'use client';

import { motion } from 'framer-motion';
import { RepoPickerCombobox } from './repo-picker';
import { TemplateVarPill } from './template-var-pill';
import { templateVariables } from '@/lib/template-variables';

const providers = ['github', 'vercel', 'slack', 'email'];

const providerActions: Record<string, string[]> = {
  github: ['pr_comment', 'create_issue', 'add_label'],
  vercel: ['redeploy', 'rollback'],
  slack: ['send_message', 'send_dm', 'upload_file'],
  email: ['send'],
};

interface ActionPickerProps {
  action: {
    provider: string;
    method: string;
    params: Record<string, string>;
    repo?: string;
  };
  onChange: (action: { provider: string; method: string; params: Record<string, string>; repo?: string }) => void;
}

const inputClass =
  'w-full h-9 px-3 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all';

const paramFields: Record<string, { name: string; placeholder: string }[]> = {
  send_message: [
    { name: 'channel', placeholder: '#alerts' },
    { name: 'message', placeholder: 'Vercel bill hit ${{condition.result}}' },
  ],
  send_dm: [
    { name: 'user', placeholder: 'U12345' },
    { name: 'message', placeholder: 'Alert from {{rule.name}}' },
  ],
  pr_comment: [
    { name: 'body', placeholder: 'This PR has no test files.' },
  ],
  create_issue: [
    { name: 'title', placeholder: 'Issue title' },
    { name: 'body', placeholder: 'Issue description' },
    { name: 'labels', placeholder: 'bug, urgent' },
  ],
  add_label: [
    { name: 'label', placeholder: 'needs-tests' },
  ],
  send: [
    { name: 'to', placeholder: '{{org.owner.email}}' },
    { name: 'subject', placeholder: 'Alert from {{rule.name}}' },
    { name: 'body', placeholder: 'Details here...' },
  ],
  redeploy: [
    { name: 'project', placeholder: 'my-app (optional)' },
  ],
  rollback: [
    { name: 'project', placeholder: 'my-app' },
  ],
};

export function ActionPicker({ action, onChange }: ActionPickerProps) {
  const availableActions = action.provider ? providerActions[action.provider] ?? [] : [];
  const fields = action.method ? paramFields[action.method] ?? [] : [];
  const isGitHub = action.provider === 'github';

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-5">
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <label className="text-xs font-medium text-content-secondary">Provider</label>
          <select
            value={action.provider}
            onChange={(e) => onChange({ provider: e.target.value, method: '', params: {}, repo: undefined })}
            className={inputClass}
          >
            <option value="">Select provider...</option>
            {providers.map((p) => (
              <option key={p} value={p}>{p.charAt(0).toUpperCase() + p.slice(1)}</option>
            ))}
          </select>
        </div>

        <div className="space-y-2">
          <label className="text-xs font-medium text-content-secondary">Action</label>
          <select
            value={action.method}
            onChange={(e) => onChange({ ...action, method: e.target.value, params: {} })}
            className={inputClass}
            disabled={!action.provider}
          >
            <option value="">Select action...</option>
            {availableActions.map((a) => (
              <option key={a} value={a}>{a.replace(/_/g, ' ')}</option>
            ))}
          </select>
        </div>
      </div>

      {isGitHub && (
        <div className="space-y-2">
          <label className="text-xs font-medium text-content-secondary">Repository</label>
          <RepoPickerCombobox
            value={action.repo ?? ''}
            onChange={(repo) => onChange({ ...action, repo })}
          />
        </div>
      )}

      {fields.length > 0 && (
        <div className="space-y-4">
          <label className="text-xs font-medium text-content-secondary">Parameters</label>
          {fields.map((field) => (
            <div key={field.name} className="space-y-1.5">
              <label className="text-2xs text-content-tertiary uppercase tracking-wider">{field.name}</label>
              <input
                type="text"
                placeholder={field.placeholder}
                value={action.params[field.name] ?? ''}
                onChange={(e) =>
                  onChange({ ...action, params: { ...action.params, [field.name]: e.target.value } })
                }
                className={inputClass}
              />
            </div>
          ))}
        </div>
      )}

      <div className="pt-2">
        <p className="text-2xs text-content-tertiary mb-2">Available template variables (click to copy, paste into any field above):</p>
        <div className="flex flex-wrap gap-1.5">
          {templateVariables.map((v) => (
            <TemplateVarPill key={v.value} value={v.value} description={v.description} />
          ))}
        </div>
        <p className="text-2xs text-content-tertiary mt-1.5">These are replaced with live values when the rule runs.</p>
      </div>
    </motion.div>
  );
}
