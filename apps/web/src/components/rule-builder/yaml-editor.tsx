'use client';

import { cn } from '@/lib/utils';

interface YamlEditorProps {
  value: string;
  onChange: (value: string) => void;
  className?: string;
}

export function YamlEditor({ value, onChange, className }: YamlEditorProps) {
  return (
    <div className={cn('relative rounded-xl border border-edge overflow-hidden', className)}>
      <div className="flex items-center justify-between px-4 py-2 border-b border-edge bg-surface-secondary/50">
        <span className="text-2xs font-medium text-content-tertiary uppercase tracking-wider">YAML</span>
        <span className="text-2xs text-content-tertiary font-mono">{value.split('\n').length} lines</span>
      </div>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        spellCheck={false}
        className="w-full min-h-[300px] p-4 bg-surface-primary text-sm font-mono text-content-primary leading-relaxed resize-y focus:outline-none placeholder:text-content-tertiary"
        placeholder={`name: my-rule\ntrigger:\n  type: schedule\n  cron: "0 9 * * *"\ncondition:\n  provider: vercel\n  check: billing.mtd\n  operator: gt\n  value: 50\naction:\n  provider: slack\n  method: send_message\n  params:\n    channel: "#alerts"\n    message: "Cost alert!"`}
      />
    </div>
  );
}
