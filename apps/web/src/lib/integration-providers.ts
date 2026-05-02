import {
  Github,
  Triangle,
  Database,
  MessageSquare,
  Mail,
} from 'lucide-react';
import type { ElementType } from 'react';

export type ProviderCategory = 'source-control' | 'communication' | 'monitoring' | 'ci-cd' | 'built-in';

export interface ProviderInfo {
  id: string;
  name: string;
  description: string;
  icon: ElementType;
  category: ProviderCategory;
  connectionType: 'oauth' | 'token' | 'credentials' | 'builtin';
  checksCount: number;
  actionsCount: number;
  fields?: { name: string; label: string; placeholder: string; type?: string; helpUrl?: string; helpText?: string }[];
  scopeHint?: string;
  requiredScopes?: string[];
  capabilities?: string[];
}

export const CATEGORY_LABELS: Record<ProviderCategory, string> = {
  'source-control': 'Source Control',
  communication: 'Communication',
  monitoring: 'Monitoring',
  'ci-cd': 'CI/CD',
  'built-in': 'Built-in',
};

export const CATEGORY_ORDER: ProviderCategory[] = [
  'source-control',
  'communication',
  'monitoring',
  'ci-cd',
  'built-in',
];

export const providers: ProviderInfo[] = [
  {
    id: 'github',
    name: 'GitHub',
    description: 'PRs, issues, workflows, and webhooks',
    icon: Github,
    category: 'source-control',
    connectionType: 'credentials',
    checksCount: 6,
    actionsCount: 3,
    fields: [{ name: 'token', label: 'Personal Access Token', placeholder: 'ghp_...', type: 'password', helpUrl: 'https://github.com/settings/tokens/new?scopes=repo,read:org&description=TinyOps', helpText: 'Create a token with repo and read:org scopes' }],
    scopeHint: 'Requires repo scope',
    requiredScopes: ['repo', 'read:org'],
    capabilities: ['Monitor PR health', 'Enforce deploy safety', 'Run automated rules', 'Track commit status'],
  },
  {
    id: 'vercel',
    name: 'Vercel',
    description: 'Deployments, billing, and usage metrics',
    icon: Triangle,
    category: 'ci-cd',
    connectionType: 'credentials',
    checksCount: 6,
    actionsCount: 2,
    fields: [{ name: 'token', label: 'API Token', placeholder: 'Your Vercel API token', type: 'password', helpUrl: 'https://vercel.com/account/tokens', helpText: 'Create a token' }],
    scopeHint: 'Requires an API token with full account access',
    requiredScopes: ['full-access'],
    capabilities: ['Track deployments', 'Monitor usage costs', 'Enforce deploy policies'],
  },
  {
    id: 'supabase',
    name: 'Supabase',
    description: 'Database and auth monitoring',
    icon: Database,
    category: 'monitoring',
    connectionType: 'credentials',
    checksCount: 2,
    actionsCount: 0,
    fields: [
      { name: 'projectUrl', label: 'Project URL', placeholder: 'https://xxx.supabase.co' },
      { name: 'serviceRoleKey', label: 'Service Role Key', placeholder: 'eyJhbGciOiJI...', type: 'password', helpText: 'Found in Project Settings > API' },
    ],
    capabilities: ['Monitor database health', 'Track auth usage'],
  },
  {
    id: 'slack',
    name: 'Slack',
    description: 'Send messages, DMs, and file uploads',
    icon: MessageSquare,
    category: 'communication',
    connectionType: 'credentials',
    checksCount: 1,
    actionsCount: 3,
    fields: [{ name: 'botToken', label: 'Bot Token', placeholder: 'xoxb-...', type: 'password', helpUrl: 'https://api.slack.com/apps', helpText: 'Find in OAuth & Permissions' }],
    scopeHint: 'Requires a Slack bot with channels:read, chat:write, files:write',
    requiredScopes: ['channels:read', 'chat:write', 'files:write'],
    capabilities: ['Send alert notifications', 'Post rule results', 'Share reports'],
  },
  {
    id: 'email',
    name: 'Email',
    description: 'Send transactional emails via Resend',
    icon: Mail,
    category: 'built-in',
    connectionType: 'builtin',
    checksCount: 0,
    actionsCount: 1,
    capabilities: ['Send email notifications'],
  },
];

export function getProviderById(id: string): ProviderInfo | undefined {
  return providers.find((p) => p.id === id);
}

export function getProvidersByCategory(): { category: ProviderCategory; label: string; providers: ProviderInfo[] }[] {
  return CATEGORY_ORDER
    .map((cat) => ({
      category: cat,
      label: CATEGORY_LABELS[cat],
      providers: providers.filter((p) => p.category === cat),
    }))
    .filter((g) => g.providers.length > 0);
}
