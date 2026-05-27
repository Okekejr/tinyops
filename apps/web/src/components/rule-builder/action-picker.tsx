'use client';

import { useState, useRef, useCallback, useMemo } from 'react';
import { motion } from 'framer-motion';
import { Link2 } from 'lucide-react';
import Link from 'next/link';
import { RepoPickerCombobox } from './repo-picker';
import { TemplateVarPill } from './template-var-pill';
import { InlineStatusBanner } from '@/components/ui/status-banner';
import { NativeSelect } from '@/components/ui/native-select';
import { getAvailableTemplateVariables } from '@/lib/template-variables';

const BLOCKED_TEMPLATE_PATTERNS = /\{\{[^}]*(?:__proto__|constructor|prototype|__defineGetter__|__defineSetter__|__lookupGetter__|__lookupSetter__|toString|valueOf)[^}]*\}\}/gi;

function validateTemplateString(template: string): Array<{ path: string; position: number }> {
  const warnings: Array<{ path: string; position: number }> = [];
  let match: RegExpExecArray | null;
  BLOCKED_TEMPLATE_PATTERNS.lastIndex = 0;
  while ((match = BLOCKED_TEMPLATE_PATTERNS.exec(template)) !== null) {
    const path = match[0].replace(/\{\{|\}\}/g, '').trim();
    warnings.push({ path, position: match.index });
  }
  return warnings;
}

const providers = ['github', 'vercel', 'slack', 'email'];

const providerLabels: Record<string, string> = {
  github: 'GitHub',
  vercel: 'Vercel',
  slack: 'Slack',
  email: 'Email',
};

const providerActions: Record<string, string[]> = {
  github: ['pr_comment', 'create_issue', 'add_label'],
  vercel: ['redeploy', 'rollback'],
  slack: ['send_message', 'send_dm', 'upload_file'],
  email: ['send'],
};

const actionLabels: Record<string, string> = {
  pr_comment: 'Comment on PR',
  create_issue: 'Create issue',
  add_label: 'Add label',
  redeploy: 'Redeploy',
  rollback: 'Rollback',
  send_message: 'Send message',
  send_dm: 'Send DM',
  upload_file: 'Upload file',
  send: 'Send email',
};

interface ActionPickerProps {
  action: {
    provider: string;
    method: string;
    params: Record<string, string>;
    repo?: string;
  };
  onChange: (action: { provider: string; method: string; params: Record<string, string>; repo?: string }) => void;
  conditionCheck?: string;
  triggerType?: string;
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

export function ActionPicker({ action, onChange, conditionCheck, triggerType }: ActionPickerProps) {
  const availableActions = action.provider ? providerActions[action.provider] ?? [] : [];
  const fields = action.method ? paramFields[action.method] ?? [] : [];
  const isGitHub = action.provider === 'github';

  const lastFocusedInputRef = useRef<HTMLInputElement | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [templateWarnings, setTemplateWarnings] = useState<Array<{ path: string; position: number }>>([]);
  const validateTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const messageFields = fields.filter((f) => ['message', 'body'].includes(f.name));
  const hasMessageFields = messageFields.length > 0;

  const availableVars = useMemo(
    () => getAvailableTemplateVariables(conditionCheck, triggerType),
    [conditionCheck, triggerType],
  );

  const handleInsert = useCallback((varValue: string): boolean => {
    const input = lastFocusedInputRef.current;
    if (!input) return false;

    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    const before = input.value.slice(0, start);
    const after = input.value.slice(end);
    const newValue = before + varValue + after;

    const fieldName = input.dataset.fieldName;
    if (fieldName) {
      onChange({ ...action, params: { ...action.params, [fieldName]: newValue } });
    }

    requestAnimationFrame(() => {
      const cursorPos = start + varValue.length;
      input.setSelectionRange(cursorPos, cursorPos);
      input.focus();
    });

    return true;
  }, [action, onChange]);

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-5">
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <label className="text-xs font-medium text-content-secondary">Provider</label>
          <NativeSelect
            value={action.provider}
            onChange={(e) => onChange({ provider: e.target.value, method: '', params: {}, repo: undefined })}
            size="md"
            className="w-full"
          >
            <option value="">Select provider...</option>
            {providers.map((p) => (
              <option key={p} value={p}>{providerLabels[p] ?? p}</option>
            ))}
          </NativeSelect>
        </div>

        <div className="space-y-2">
          <label className="text-xs font-medium text-content-secondary">Action</label>
          <NativeSelect
            value={action.method}
            onChange={(e) => onChange({ ...action, method: e.target.value, params: {} })}
            size="md"
            className="w-full"
            disabled={!action.provider}
          >
            <option value="">Select action...</option>
            {availableActions.map((a) => (
              <option key={a} value={a}>{actionLabels[a] ?? a.replace(/_/g, ' ')}</option>
            ))}
          </NativeSelect>
        </div>
      </div>

      {action.provider && action.provider !== 'email' && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-surface-secondary/30 border border-edge">
          <Link2 className="h-3.5 w-3.5 text-content-tertiary shrink-0" />
          <span className="text-2xs text-content-tertiary">
            Requires a connected {providerLabels[action.provider] ?? action.provider} integration.{' '}
            <Link href="/integrations" className="text-accent hover:underline">Check integrations</Link>
          </span>
        </div>
      )}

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
                data-field-name={field.name}
                onFocus={(e) => { lastFocusedInputRef.current = e.currentTarget; }}
                onChange={(e) => {
                  const value = e.target.value;
                  onChange({ ...action, params: { ...action.params, [field.name]: value } });
                  if (validateTimeoutRef.current) clearTimeout(validateTimeoutRef.current);
                  validateTimeoutRef.current = setTimeout(() => {
                    const allValues = Object.values({ ...action.params, [field.name]: value }).join(' ');
                    setTemplateWarnings(validateTemplateString(allValues));
                  }, 500);
                }}
                onBlur={() => {
                  if (validateTimeoutRef.current) clearTimeout(validateTimeoutRef.current);
                  const allValues = Object.values(action.params).join(' ');
                  setTemplateWarnings(validateTemplateString(allValues));
                }}
                className={inputClass}
              />
            </div>
          ))}
          {templateWarnings.length > 0 && (
            <InlineStatusBanner
              severity="warning"
              title={`"${templateWarnings[0].path}" is not a valid template variable`}
              detail="Available paths: event.*, repo.*, org.*, user.*, condition.*"
              dismissible
            />
          )}
        </div>
      )}

      {hasMessageFields && (
        <div className="pt-1">
          <button
            type="button"
            onClick={() => setShowPreview(!showPreview)}
            className="text-2xs text-accent hover:text-accent-muted transition-colors"
          >
            {showPreview ? 'Hide preview' : 'Preview with sample values'}
          </button>
          {showPreview && messageFields.map((field) => {
            const raw = action.params[field.name] ?? '';
            if (!raw) return null;
            let resolved = raw;
            for (const v of availableVars) {
              resolved = resolved.replaceAll(v.value, v.example);
            }
            return (
              <div key={field.name} className="mt-2 rounded-lg bg-surface-secondary/30 border border-edge px-3 py-2">
                <p className="text-2xs text-content-tertiary uppercase tracking-wider mb-1">{field.name} preview</p>
                <p className="text-xs text-content-secondary italic">{resolved}</p>
              </div>
            );
          })}
        </div>
      )}

      <div className="pt-2">
        <p className="text-2xs text-content-tertiary mb-2">Available template variables (click to insert into focused field, or copy):</p>
        <div className="flex flex-wrap gap-1.5">
          {availableVars.map((v) => (
            <TemplateVarPill
              key={v.value}
              value={v.value}
              description={v.description}
              example={v.example}
              onInsert={handleInsert}
            />
          ))}
        </div>
        <p className="text-2xs text-content-tertiary mt-1.5">These are replaced with live values when the rule runs.</p>
      </div>
    </motion.div>
  );
}
