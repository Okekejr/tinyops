'use client';

import { useState } from 'react';
import { motion } from 'framer-motion';
import {
  User,
  Users,
  CreditCard,
  Key,
  AlertTriangle,
  Copy,
  Check,
  Zap,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { PageTransition } from '@/components/ui/motion';
import { cn } from '@/lib/utils';

const tabs = [
  { id: 'profile', label: 'Profile', icon: User },
  { id: 'team', label: 'Team', icon: Users },
  { id: 'billing', label: 'Billing', icon: CreditCard },
  { id: 'api', label: 'API', icon: Key },
  { id: 'danger', label: 'Danger Zone', icon: AlertTriangle },
];

const inputClass =
  'w-full h-9 px-3 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all';

function UsageMeter({ label, used, limit }: { label: string; used: number; limit: number | string }) {
  const isUnlimited = limit === -1 || limit === 'Unlimited';
  const percentage = isUnlimited ? 10 : (used / (limit as number)) * 100;
  const isNearLimit = !isUnlimited && percentage > 80;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs text-content-secondary">{label}</span>
        <span className="text-xs font-mono text-content-tertiary">
          {used} / {isUnlimited ? '∞' : limit}
        </span>
      </div>
      <div className="h-1.5 rounded-full bg-surface-tertiary overflow-hidden">
        <motion.div
          initial={{ width: 0 }}
          animate={{ width: `${Math.min(percentage, 100)}%` }}
          transition={{ duration: 0.8, ease: [0.25, 0.46, 0.45, 0.94] }}
          className={cn('h-full rounded-full', isNearLimit ? 'bg-warning' : 'bg-accent')}
        />
      </div>
    </div>
  );
}

function ProfileTab() {
  return (
    <div className="space-y-6 max-w-lg">
      <div className="space-y-1.5">
        <label className="text-xs font-medium text-content-secondary">Display Name</label>
        <input type="text" defaultValue="Emmanuel" className={inputClass} />
      </div>
      <div className="space-y-1.5">
        <label className="text-xs font-medium text-content-secondary">Email</label>
        <input type="email" defaultValue="emmanuel@example.com" className={inputClass} />
      </div>
      <div className="space-y-1.5">
        <label className="text-xs font-medium text-content-secondary">New Password</label>
        <input type="password" placeholder="Leave blank to keep current" className={inputClass} />
      </div>
      <Button size="md">Save Changes</Button>
    </div>
  );
}

function TeamTab() {
  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-edge p-5 bg-surface-secondary/30">
        <div className="flex items-center gap-3 mb-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-accent/20 text-accent text-sm font-semibold">E</div>
          <div>
            <p className="text-sm font-medium text-content-primary">Emmanuel</p>
            <p className="text-2xs text-content-tertiary">emmanuel@example.com</p>
          </div>
          <Badge variant="accent" className="ml-auto">Owner</Badge>
        </div>
      </div>
      <div className="rounded-xl border border-dashed border-edge p-8 text-center">
        <Users className="h-6 w-6 text-content-tertiary mx-auto mb-3" />
        <p className="text-sm text-content-secondary mb-1">Invite team members</p>
        <p className="text-xs text-content-tertiary mb-4">Available on Team and Business plans</p>
        <Button variant="secondary" size="sm">Upgrade to Team</Button>
      </div>
    </div>
  );
}

function BillingTab() {
  return (
    <div className="space-y-8">
      <div className="rounded-xl border border-accent/20 bg-accent/[0.02] p-6">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent/10">
              <Zap className="h-5 w-5 text-accent" />
            </div>
            <div>
              <p className="text-sm font-semibold text-content-primary">Free Plan</p>
              <p className="text-xs text-content-tertiary">Perfect for getting started</p>
            </div>
          </div>
          <Button size="sm">Upgrade to Pro</Button>
        </div>
      </div>

      <div className="space-y-4">
        <h3 className="text-sm font-medium text-content-primary">Current Usage</h3>
        <UsageMeter label="Rules" used={3} limit={5} />
        <UsageMeter label="Executions today" used={47} limit={100} />
        <UsageMeter label="Integrations" used={2} limit={2} />
      </div>

      <div className="grid grid-cols-4 gap-3">
        {[
          { name: 'Free', price: '$0', features: '5 rules, 100/day' },
          { name: 'Pro', price: '$19/mo', features: '50 rules, 5K/day' },
          { name: 'Team', price: '$49/mo', features: 'Unlimited rules' },
          { name: 'Business', price: '$99/mo', features: 'Everything + SSO' },
        ].map((plan) => (
          <div key={plan.name} className={cn(
            'rounded-xl border p-4 text-center transition-colors',
            plan.name === 'Free' ? 'border-accent/30 bg-accent/[0.02]' : 'border-edge hover:border-edge-secondary',
          )}>
            <p className="text-sm font-semibold text-content-primary">{plan.name}</p>
            <p className="text-lg font-bold text-content-primary mt-1">{plan.price}</p>
            <p className="text-2xs text-content-tertiary mt-1">{plan.features}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function ApiTab() {
  const [copied, setCopied] = useState(false);
  const webhookUrl = 'https://api.tinyops.dev/api/webhooks';

  const handleCopy = () => {
    navigator.clipboard.writeText(webhookUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="space-y-6 max-w-lg">
      <div className="space-y-2">
        <label className="text-xs font-medium text-content-secondary">Webhook Base URL</label>
        <div className="flex items-center gap-2">
          <code className="flex-1 h-9 flex items-center px-3 rounded-lg bg-surface-secondary border border-edge text-xs font-mono text-content-secondary truncate">
            {webhookUrl}
          </code>
          <Button variant="secondary" size="sm" onClick={handleCopy}>
            {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
          </Button>
        </div>
        <p className="text-2xs text-content-tertiary">
          Each rule with a webhook trigger gets a unique URL with a secret token.
        </p>
      </div>
    </div>
  );
}

function DangerTab() {
  return (
    <div className="space-y-6 max-w-lg">
      <div className="rounded-xl border border-danger/20 bg-danger/[0.02] p-5">
        <h3 className="text-sm font-semibold text-danger mb-1">Delete Account</h3>
        <p className="text-xs text-content-tertiary mb-4">
          Permanently delete your account, all organizations, rules, and execution history. This cannot be undone.
        </p>
        <Button variant="danger" size="sm">Delete Account</Button>
      </div>
    </div>
  );
}

const tabContent: Record<string, React.FC> = {
  profile: ProfileTab,
  team: TeamTab,
  billing: BillingTab,
  api: ApiTab,
  danger: DangerTab,
};

export default function SettingsPage() {
  const [activeTab, setActiveTab] = useState('profile');
  const ActiveContent = tabContent[activeTab];

  return (
    <PageTransition>
      <div className="mb-8">
        <h2 className="text-xl font-semibold text-content-primary tracking-tight">Settings</h2>
        <p className="text-sm text-content-tertiary mt-1">Manage your account, team, and billing</p>
      </div>

      <div className="flex gap-8">
        <nav className="w-48 shrink-0 space-y-0.5">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'relative flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors duration-150',
                activeTab === tab.id
                  ? 'text-content-primary bg-surface-secondary'
                  : 'text-content-tertiary hover:text-content-secondary hover:bg-surface-secondary/50',
                tab.id === 'danger' && 'text-danger/70 hover:text-danger',
              )}
            >
              {activeTab === tab.id && (
                <motion.div
                  layoutId="settings-tab"
                  className="absolute inset-0 rounded-lg bg-surface-secondary"
                  transition={{ type: 'spring', bounce: 0.15, duration: 0.4 }}
                />
              )}
              <tab.icon className={cn('relative z-10 h-4 w-4', activeTab === tab.id && tab.id !== 'danger' && 'text-accent')} />
              <span className="relative z-10">{tab.label}</span>
            </button>
          ))}
        </nav>

        <div className="flex-1 min-w-0">
          <motion.div
            key={activeTab}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
          >
            <ActiveContent />
          </motion.div>
        </div>
      </div>
    </PageTransition>
  );
}
