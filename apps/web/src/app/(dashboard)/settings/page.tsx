'use client';

import { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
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
  Loader2,
  Lock,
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
import { useBillingStatus } from '@/contexts/billing-status-context';
import { GracePeriodCard } from '@/components/billing/grace-period-card';
import { PaymentRecoveryForm } from '@/components/billing/payment-recovery-form';
import { RecoveryConfirmation } from '@/components/billing/recovery-confirmation';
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
  const exceeded = !isUnlimited && used > (limit as number);
  const isNearLimit = !isUnlimited && (percentage > 80 || exceeded);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs text-content-secondary">{label}</span>
        <span className="text-xs font-mono text-content-tertiary">
          {used} / {isUnlimited ? '∞' : limit}{exceeded ? ' (over limit)' : ''}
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

function ProfileTab({ onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void }) {
  const { update: updateSession } = useSession();
  const prefersReducedMotion = useReducedMotion();

  const [name, setName] = useState('');
  const [initialName, setInitialName] = useState('');
  const [email, setEmail] = useState('');
  const [isOAuth, setIsOAuth] = useState(false);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswordSection, setShowPasswordSection] = useState(false);

  const [saving, setSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saved'>('idle');

  const loadProfile = useCallback(() => {
    setLoading(true);
    setFetchError(false);
    apiClient.getProfile().then((profile) => {
      setName(profile.name ?? '');
      setInitialName(profile.name ?? '');
      setEmail(profile.email ?? '');
      setIsOAuth(profile.isOAuth);
      setLoading(false);
    }).catch(() => {
      setFetchError(true);
      setLoading(false);
    });
  }, []);

  useEffect(() => { loadProfile(); }, [loadProfile]);

  const isDirty = name !== initialName || newPassword.length > 0;

  useEffect(() => { onDirtyChange?.(isDirty); }, [isDirty, onDirtyChange]);

  const nameError = name.trim().length > 0 && name.trim().length < 2
    ? 'Name must be at least 2 characters' : '';

  const getPasswordStrength = (pw: string): { level: number; label: string } => {
    if (pw.length === 0) return { level: 0, label: '' };
    let score = 0;
    if (pw.length >= 8) score++;
    if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
    if (/\d/.test(pw)) score++;
    if (/[^a-zA-Z0-9]/.test(pw)) score++;
    const labels = ['Weak', 'Fair', 'Good', 'Strong'];
    return { level: score, label: labels[Math.min(score, 3)] };
  };
  const passwordStrength = getPasswordStrength(newPassword);

  const passwordError = newPassword.length > 0 && newPassword.length < 8
    ? 'Password must be at least 8 characters'
    : newPassword.length > 72
      ? 'Password must be 72 characters or fewer'
      : '';
  const confirmError = confirmPassword.length > 0 && confirmPassword !== newPassword
    ? 'Passwords do not match' : '';
  const canSave = isDirty && !nameError && !passwordError && !confirmError
    && (!newPassword || (currentPassword.length > 0 && confirmPassword === newPassword));

  const normalizeError = (message: string): string => {
    if (message.includes('fetch') || message.includes('network') || message.includes('Failed')) {
      return 'Unable to save changes. Check your connection and try again.';
    }
    if (message.includes('500') || message.includes('Internal')) {
      return 'Something went wrong on our end. Please try again in a moment.';
    }
    return message;
  };

  const handleSave = useCallback(async () => {
    if (!canSave || saving) return;
    const previousName = initialName;
    setSaving(true);
    try {
      const payload: { name?: string; currentPassword?: string; newPassword?: string } = {};
      if (name !== initialName) payload.name = name.trim();
      if (newPassword) {
        payload.currentPassword = currentPassword;
        payload.newPassword = newPassword;
      }
      const result = await apiClient.updateProfile(payload);
      setInitialName(name.trim());
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowPasswordSection(false);
      setSaveStatus('saved');
      setTimeout(() => setSaveStatus('idle'), 2000);
      toast.success(payload.name ? `Name updated to ${result.name}` : 'Profile updated', {
        action: payload.name ? {
          label: 'Undo',
          onClick: async () => {
            try {
              await apiClient.updateProfile({ name: previousName });
              setName(previousName);
              setInitialName(previousName);
              updateSession({ name: previousName }).catch(() => {});
              toast.success('Name reverted');
            } catch { /* best effort */ }
          },
        } : undefined,
      });
      if (payload.name) {
        updateSession({ name: result.name }).catch(() => {});
      }
    } catch (e) {
      toast.error(normalizeError((e as Error).message));
    } finally {
      setSaving(false);
    }
  }, [canSave, saving, name, initialName, currentPassword, newPassword, confirmPassword, updateSession]);

  const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.userAgent);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault();
        if (canSave) handleSave();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [canSave, handleSave]);

  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (isDirty) { e.preventDefault(); }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isDirty]);

  if (loading) {
    return (
      <div className="space-y-8 max-w-lg">
        <div className="space-y-1">
          <Skeleton className="h-4 w-36" />
          <Skeleton className="h-3 w-56" />
        </div>
        <div className="space-y-1.5">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-9 w-full rounded-lg" />
        </div>
        <div className="space-y-1.5">
          <Skeleton className="h-3 w-12" />
          <Skeleton className="h-9 w-full rounded-lg" />
          <Skeleton className="h-3 w-48" />
        </div>
        <div className="border-t border-edge pt-6 space-y-3">
          <Skeleton className="h-4 w-16" />
          <Skeleton className="h-3 w-32" />
        </div>
        <Skeleton className="h-9 w-28 rounded-md" />
      </div>
    );
  }

  if (fetchError) {
    return (
      <div className="max-w-lg rounded-xl border border-edge bg-surface-secondary/30 p-8 text-center">
        <AlertTriangle className="h-6 w-6 text-warning mx-auto mb-3" />
        <p className="text-sm text-content-primary mb-1">Could not load your profile</p>
        <p className="text-2xs text-content-tertiary mb-4">Check your connection and try again.</p>
        <Button size="sm" onClick={loadProfile}>Retry</Button>
      </div>
    );
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); if (canSave) handleSave(); }} className="space-y-8 max-w-lg">
      <div className="space-y-5">
        <div>
          <h3 className="text-sm font-medium text-content-primary">Personal Information</h3>
          <p className="text-2xs text-content-tertiary mt-1">This is how you appear across TinyOps</p>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="profile-name" className="text-xs font-medium text-content-secondary">Display Name</label>
          <input
            id="profile-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={inputClass}
            placeholder="Your name"
            autoComplete="name"
          />
          {nameError && <p className="text-2xs text-danger" role="alert">{nameError}</p>}
        </div>

        <div className="space-y-1.5">
          <label htmlFor="profile-email" className="text-xs font-medium text-content-secondary">Email</label>
          {isOAuth ? (
            <div className="h-9 flex items-center px-3 rounded-lg bg-surface-tertiary/50 text-sm text-content-tertiary select-all">
              {email}
              <span className="ml-auto text-2xs text-content-tertiary flex items-center gap-1">
                <Lock className="h-3 w-3" /> GitHub
              </span>
            </div>
          ) : (
            <input
              id="profile-email"
              type="email"
              value={email}
              readOnly
              className={cn(inputClass, 'text-content-tertiary cursor-not-allowed bg-surface-tertiary/50')}
            />
          )}
          <p className="text-2xs text-content-tertiary">
            {isOAuth ? 'Email is managed by your GitHub account' : 'Contact support to change your email'}
          </p>
        </div>
      </div>

      {!isOAuth ? (
        <div className="border-t border-edge pt-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-medium text-content-primary">Security</h3>
              <p className="text-2xs text-content-tertiary mt-1">Update your password</p>
            </div>
            {!showPasswordSection && (
              <Button variant="secondary" size="sm" onClick={() => setShowPasswordSection(true)} type="button">
                Change Password
              </Button>
            )}
          </div>

          <AnimatePresence>
            {showPasswordSection && (
              <motion.div
                initial={prefersReducedMotion ? false : { height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={prefersReducedMotion ? undefined : { height: 0, opacity: 0 }}
                transition={{ duration: prefersReducedMotion ? 0 : 0.2 }}
                className="overflow-hidden"
              >
                <div className="space-y-4 rounded-xl border border-edge bg-surface-secondary/30 p-5">
                  <div className="space-y-1.5">
                    <label htmlFor="profile-current-password" className="text-xs font-medium text-content-secondary">Current Password</label>
                    <input
                      id="profile-current-password"
                      type="password"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      className={inputClass}
                      placeholder="Enter current password"
                      autoComplete="current-password"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="profile-new-password" className="text-xs font-medium text-content-secondary">New Password</label>
                    <input
                      id="profile-new-password"
                      type="password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className={inputClass}
                      placeholder="At least 8 characters"
                      autoComplete="new-password"
                    />
                    {newPassword.length > 0 && (
                      <div>
                        <div
                          className="flex gap-1 mt-1.5"
                          role="meter"
                          aria-label="Password strength"
                          aria-valuenow={passwordStrength.level}
                          aria-valuemin={0}
                          aria-valuemax={4}
                        >
                          {[1, 2, 3, 4].map((i) => (
                            <div
                              key={i}
                              className={cn(
                                'h-1 flex-1 rounded-full transition-colors',
                                passwordStrength.level >= i
                                  ? i <= 1 ? 'bg-danger' : i <= 2 ? 'bg-warning' : i <= 3 ? 'bg-accent' : 'bg-success'
                                  : 'bg-surface-tertiary',
                              )}
                            />
                          ))}
                        </div>
                        <p className="text-2xs text-content-tertiary mt-1" aria-live="polite">
                          {passwordStrength.label} — use a mix of letters, numbers, and symbols
                        </p>
                      </div>
                    )}
                    {passwordError && <p className="text-2xs text-danger" role="alert">{passwordError}</p>}
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="profile-confirm-password" className="text-xs font-medium text-content-secondary">Confirm New Password</label>
                    <input
                      id="profile-confirm-password"
                      type="password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className={inputClass}
                      placeholder="Confirm new password"
                      autoComplete="new-password"
                    />
                    {confirmError && <p className="text-2xs text-danger" role="alert">{confirmError}</p>}
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    type="button"
                    onClick={() => {
                      setShowPasswordSection(false);
                      setCurrentPassword('');
                      setNewPassword('');
                      setConfirmPassword('');
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      ) : (
        <div className="border-t border-edge pt-6">
          <h3 className="text-sm font-medium text-content-primary mb-2">Security</h3>
          <p className="text-xs text-content-tertiary">
            Your account is connected to GitHub. You sign in using your GitHub credentials, so there is no separate password to manage.
            To update your login security, visit your{' '}
            <a href="https://github.com/settings/security" target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
              GitHub security settings
            </a>.
          </p>
        </div>
      )}

      <div className="flex items-center gap-3">
        <Button
          type="submit"
          size="md"
          disabled={!canSave || saving}
          className={cn(
            'transition-all',
            saveStatus === 'saved' && 'bg-success/10 text-success border-success/20',
            !isDirty && 'opacity-40 cursor-not-allowed',
          )}
        >
          {saving ? (
            <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving...</>
          ) : saveStatus === 'saved' ? (
            <><Check className="h-3.5 w-3.5" /> Saved</>
          ) : (
            'Save Changes'
          )}
        </Button>
        {isDirty && (
          <span className="text-2xs text-content-tertiary">
            {isMac ? '⌘S' : 'Ctrl+S'} to save
          </span>
        )}
        <span className="sr-only" aria-live="polite">
          {saveStatus === 'saved' ? 'Profile saved successfully' : ''}
        </span>
      </div>
    </form>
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
  const [portalLoading, setPortalLoading] = useState(false);
  const { billingStatus, loading } = useBillingStatus();

  const handleManageBilling = async () => {
    setPortalLoading(true);
    try {
      const { url } = await apiClient.createPortalSession();
      window.location.href = url;
    } catch {
      toast.error('Failed to open billing portal');
    } finally {
      setPortalLoading(false);
    }
  };

  if (loading || !billingStatus) {
    return (
      <div className="space-y-8">
        <Skeleton className="h-24 rounded-xl" />
        <Skeleton className="h-32 rounded-xl" />
      </div>
    );
  }

  const { plan, paymentStatus, usage, isBillingManager, hasStripeCustomer } = billingStatus;
  const planLabel = plan.charAt(0).toUpperCase() + plan.slice(1);
  const isPastDue = paymentStatus === 'past_due';
  const isUnpaid = paymentStatus === 'unpaid';
  const proPriceId = process.env.NEXT_PUBLIC_STRIPE_PRO_MONTHLY_PRICE_ID;

  return (
    <div className="space-y-8">
      <RecoveryConfirmation />
      {(isPastDue || isUnpaid) && <GracePeriodCard />}
      {isUnpaid && <PaymentRecoveryForm />}

      <div className={cn(
        'rounded-xl border p-6',
        isPastDue ? 'border-warning/20 bg-warning/[0.02]' : 'border-accent/20 bg-accent/[0.02]',
      )}>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className={cn(
              'flex h-10 w-10 items-center justify-center rounded-xl',
              isPastDue ? 'bg-warning/10' : 'bg-accent/10',
            )}>
              <Zap className={cn('h-5 w-5', isPastDue ? 'text-warning' : 'text-accent')} />
            </div>
            <div>
              <p className="text-sm font-semibold text-content-primary">{planLabel} Plan</p>
              <p className="text-xs text-content-tertiary">
                {isPastDue && 'Payment issue — '}
                {plan === 'free' ? 'Perfect for getting started' : `$${plan === 'pro' ? '19' : plan === 'team' ? '49' : '99'}/mo`}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {hasStripeCustomer && isBillingManager && (
              <Button variant="ghost" size="sm" onClick={handleManageBilling} disabled={portalLoading}>
                Manage Billing
              </Button>
            )}
            {plan === 'free' && proPriceId && (
              <Button size="sm" onClick={async () => {
                try {
                  const { url } = await apiClient.createCheckoutSession(proPriceId);
                  window.location.href = url;
                } catch { toast.error('Failed to start checkout'); }
              }}>
                Upgrade to Pro
              </Button>
            )}
          </div>
        </div>
      </div>

      <div className="space-y-4">
        <h3 className="text-sm font-medium text-content-primary">Current Usage</h3>
        <UsageMeter label="Rules" used={usage.rules.used} limit={usage.rules.limit} />
        <UsageMeter label="Executions today" used={usage.executionsPerDay.used} limit={usage.executionsPerDay.limit} />
        <UsageMeter label="Integrations" used={usage.integrations.used} limit={usage.integrations.limit} />
      </div>

      <div className="grid grid-cols-4 gap-3">
        {[
          { name: 'Free', price: '$0', features: '5 rules, 100/day' },
          { name: 'Pro', price: '$19/mo', features: '50 rules, 5K/day' },
          { name: 'Team', price: '$49/mo', features: 'Unlimited rules' },
          { name: 'Business', price: '$99/mo', features: 'Everything + SSO' },
        ].map((p) => (
          <div key={p.name} className={cn(
            'rounded-xl border p-4 text-center transition-colors',
            p.name.toLowerCase() === plan ? 'border-accent/30 bg-accent/[0.02]' : 'border-edge hover:border-edge-secondary',
          )}>
            <p className="text-sm font-semibold text-content-primary">{p.name}</p>
            <p className="text-lg font-bold text-content-primary mt-1">{p.price}</p>
            <p className="text-2xs text-content-tertiary mt-1">{p.features}</p>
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
        <Button
          variant="danger"
          size="sm"
          onClick={() => {
            window.open('mailto:support@tinyops.dev?subject=Account%20Deletion%20Request', '_blank');
            toast('Account deletion request', {
              description: 'Send the email to complete your deletion request. We will process it within 30 days.',
            });
          }}
        >
          Request Account Deletion
        </Button>
      </div>
    </div>
  );
}

export default function SettingsPage() {
  const [activeTab, setActiveTab] = useState('profile');
  const [profileDirty, setProfileDirty] = useState(false);

  const handleTabSwitch = (tabId: string) => {
    if (profileDirty && activeTab === 'profile') {
      if (!window.confirm('You have unsaved changes. Discard them?')) return;
    }
    setActiveTab(tabId);
  };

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
              onClick={() => handleTabSwitch(tab.id)}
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
            {activeTab === 'profile' && <ProfileTab onDirtyChange={setProfileDirty} />}
            {activeTab === 'team' && <TeamTab />}
            {activeTab === 'billing' && <BillingTab />}
            {activeTab === 'api' && <ApiTab />}
            {activeTab === 'danger' && <DangerTab />}
          </motion.div>
        </div>
      </div>
    </PageTransition>
  );
}
