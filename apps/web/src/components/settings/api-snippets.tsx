'use client';

import { useState } from 'react';
import { Copy, Check } from 'lucide-react';
import { cn } from '@/lib/utils';

const SNIPPETS = {
  curl: `curl -X GET https://api.tinyops.cc/api/rules \\
  -H "Authorization: Bearer sk_live_YOUR_KEY" \\
  -H "Content-Type: application/json"`,
  node: `const res = await fetch('https://api.tinyops.cc/api/rules', {
  headers: {
    'Authorization': 'Bearer sk_live_YOUR_KEY',
    'Content-Type': 'application/json',
  },
});
const rules = await res.json();`,
  python: `import requests

res = requests.get(
    'https://api.tinyops.cc/api/rules',
    headers={
        'Authorization': 'Bearer sk_live_YOUR_KEY',
        'Content-Type': 'application/json',
    },
)
rules = res.json()`,
};

type Lang = keyof typeof SNIPPETS;
const TABS: { id: Lang; label: string }[] = [
  { id: 'curl', label: 'cURL' },
  { id: 'node', label: 'Node.js' },
  { id: 'python', label: 'Python' },
];

export function ApiSnippets() {
  const [activeTab, setActiveTab] = useState<Lang>('curl');
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(SNIPPETS[activeTab]);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="space-y-3">
      <h3 className="text-sm font-medium text-content-primary">Quick Start</h3>

      <div className="rounded-xl border border-edge overflow-hidden">
        <div className="flex items-center justify-between border-b border-edge bg-surface-secondary/50 px-3 py-1.5">
          <div className="flex items-center gap-1">
            {TABS.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  'px-3 py-1 text-2xs rounded-md transition-colors',
                  activeTab === tab.id
                    ? 'bg-surface-primary text-content-primary shadow-sm'
                    : 'text-content-tertiary hover:text-content-secondary',
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <button
            onClick={handleCopy}
            className="flex items-center gap-1 px-2 py-1 rounded-md text-2xs text-content-tertiary hover:text-content-secondary hover:bg-surface-tertiary transition-colors"
          >
            {copied ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
        <pre className="p-4 text-xs font-mono text-content-secondary overflow-x-auto leading-relaxed bg-surface-primary/50">
          {SNIPPETS[activeTab]}
        </pre>
      </div>
    </div>
  );
}
