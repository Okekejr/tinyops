'use client';

import { useState, useEffect, useCallback } from 'react';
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
  Plus,
  Mail,
} from 'lucide-react';
import { useSession } from 'next-auth/react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { PageTransition } from '@/components/ui/motion';
import { MemberRow } from '@/components/team/member-row';
import { InviteModal } from '@/components/team/invite-modal';
import { apiClient } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import type { TeamMember } from '@tinyops/shared';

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
  const { data: session } = useSession();
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [invitations, setInvitations] = useState<{ id: string; email: string; role: string; createdAt: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [inviteOpen, setInviteOpen] = useState(false);
  const currentUserId = session?.user?.id;
  const currentUserRole = (session as { user?: { orgRole?: string } })?.user?.orgRole ?? 'member';
  const canManage = currentUserRole === 'owner' || currentUserRole === 'admin';

  const fetchTeam = useCallback(() => {
    Promise.all([
      apiClient.getTeamMembers(),
      canManage ? apiClient.getInvitations() : Promise.resolve([]),
    ])
      .then(([m, inv]) => {
        setMembers(m as TeamMember[]);
        setInvitations(inv as { id: string; email: string; role: string; createdAt: string }[]);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [canManage]);

  useEffect(() => { fetchTeam(); }, [fetchTeam]);

  const handleChangeRole = async (memberId: string, newRole: string) => {
    const member = members.find((m) => m.id === memberId);
    if (!window.confirm(
      `Change ${member?.name ?? 'this member'}'s role to ${newRole}?${newRole === 'member' ? ' They will no longer be able to: approve requests, delete rules, manage team members.' : ''}`
    )) return;
    try {
      await apiClient.changeMemberRole(memberId, newRole);
      toast.success(`${member?.name ?? 'Member'} is now ${newRole === 'admin' ? 'an Admin' : 'a Member'}`);
      fetchTeam();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const handleRemove = async (memberId: string) => {
    const member = members.find((m) => m.id === memberId);
    if (!window.confirm(
      `Remove ${member?.name ?? 'this member'} from the team? They will lose access to all rules and configurations.`
    )) return;
    try {
      await apiClient.removeMember(memberId);
      toast.success('Member removed');
      fetchTeam();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const handleTransferOwnership = async (memberId: string) => {
    const member = members.find((m) => m.id === memberId);
    if (!window.confirm(
      `Transfer ownership to ${member?.name ?? 'this member'}? You will become an admin.`
    )) return;
    try {
      await apiClient.transferOwnership(member?.userId ?? memberId);
      toast.success('Ownership transferred');
      fetchTeam();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const handleRevokeInvitation = async (id: string) => {
    try {
      await apiClient.revokeInvitation(id);
      toast.success('Invitation revoked');
      fetchTeam();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        {[1, 2].map((i) => (
          <div key={i} className="flex items-center gap-3 p-4">
            <Skeleton className="h-8 w-8 rounded-full" />
            <div className="space-y-1.5">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-44" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  const isOnlyOwner = members.length === 1;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium text-content-primary">
          Team Members ({members.length})
        </h3>
        {canManage && (
          <Button size="sm" onClick={() => setInviteOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            Invite
          </Button>
        )}
      </div>

      {isOnlyOwner && canManage && (
        <div className="rounded-xl border border-dashed border-accent/30 bg-accent/[0.02] p-6 text-center">
          <Users className="h-7 w-7 text-accent mx-auto mb-3" />
          <p className="text-sm font-medium text-content-primary mb-1">
            Your team plan is active!
          </p>
          <p className="text-xs text-content-tertiary mb-4">
            Invite your first teammate to start collaborating.
          </p>
          <Button size="sm" onClick={() => setInviteOpen(true)}>
            Invite Team Member
          </Button>
        </div>
      )}

      <div className="rounded-xl border border-edge divide-y divide-edge">
        {members.map((m) => (
          <MemberRow
            key={m.id}
            id={m.id}
            name={m.name}
            email={m.email}
            role={m.role}
            avatarUrl={m.avatarUrl}
            isCurrentUser={m.userId === currentUserId}
            currentUserRole={currentUserRole}
            onChangeRole={handleChangeRole}
            onRemove={handleRemove}
            onTransferOwnership={handleTransferOwnership}
          />
        ))}
      </div>

      {canManage && invitations.length > 0 && (
        <div className="space-y-3">
          <h4 className="text-xs font-medium text-content-tertiary uppercase tracking-wider">
            Pending Invitations ({invitations.length})
          </h4>
          <div className="rounded-xl border border-edge divide-y divide-edge">
            {invitations.map((inv) => (
              <div key={inv.id} className="flex items-center gap-3 px-4 py-3">
                <Mail className="h-4 w-4 text-content-tertiary shrink-0" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-content-secondary truncate">{inv.email}</p>
                </div>
                <Badge variant="default" className="capitalize">{inv.role}</Badge>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={async () => {
                    try { await apiClient.resendInvitation(inv.id); toast.success('Invitation resent'); } catch (e) { toast.error((e as Error).message); }
                  }}
                >
                  Resend
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => handleRevokeInvitation(inv.id)}
                >
                  Revoke
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      {canManage && <ApprovalSettingsSection />}

      <InviteModal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        onInvited={fetchTeam}
      />
    </div>
  );
}

const APPROVAL_SETTINGS_OPTIONS = [
  { key: 'enable_production_rule', label: 'When someone tries to enable a rule that affects live repositories' },
  { key: 'delete_rule_with_history', label: 'When someone tries to delete a rule that has execution history' },
  { key: 'edit_active_policy', label: 'When someone tries to edit a policy that is currently active' },
];

function ApprovalSettingsSection() {
  const [settings, setSettings] = useState<{ requireApprovalFor: string[] }>({ requireApprovalFor: [] });
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    apiClient.getApprovalSettings().then((data) => {
      if (data && Array.isArray((data as { requireApprovalFor?: string[] }).requireApprovalFor)) {
        setSettings({ requireApprovalFor: (data as { requireApprovalFor: string[] }).requireApprovalFor });
      }
      setLoaded(true);
    }).catch(() => setLoaded(true));
  }, []);

  const toggle = async (key: string) => {
    const current = settings.requireApprovalFor;
    const next = current.includes(key) ? current.filter((k) => k !== key) : [...current, key];
    const updated = { ...settings, requireApprovalFor: next };
    setSettings(updated);
    try {
      await apiClient.updateApprovalSettings(updated);
      toast.success('Approval settings updated');
    } catch (e) {
      toast.error((e as Error).message);
      setSettings(settings);
    }
  };

  if (!loaded) return null;

  return (
    <div className="space-y-3 mt-8 pt-6 border-t border-edge">
      <h4 className="text-sm font-medium text-content-primary">Approval Settings</h4>
      <p className="text-2xs text-content-tertiary">Require admin approval before certain actions take effect.</p>
      <div className="space-y-2.5">
        {APPROVAL_SETTINGS_OPTIONS.map((opt) => (
          <label key={opt.key} className="flex items-start gap-3 text-xs text-content-secondary cursor-pointer">
            <input
              type="checkbox"
              className="mt-0.5 accent-accent"
              checked={settings.requireApprovalFor.includes(opt.key)}
              onChange={() => toggle(opt.key)}
            />
            <span>{opt.label}</span>
          </label>
        ))}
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
