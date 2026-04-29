'use client';

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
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
  Building2,
  Camera,
  Eye,
  Calendar,
  Sparkles,
  Search,
  X,
} from 'lucide-react';
import { useSession } from 'next-auth/react';
import { toast } from 'sonner';
import { formatErrorForUser } from '@/lib/format-error';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { PageTransition } from '@/components/ui/motion';
import { MemberRow } from '@/components/team/member-row';
import { InviteModal } from '@/components/team/invite-modal';
import { apiClient } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { usePermissions } from '@/hooks/use-permissions';
import { useBillingStatus } from '@/contexts/billing-status-context';
import { AvatarUploadModal } from '@/components/settings/avatar-upload-modal';
import { CopyButton } from '@/components/ui/copy-button';
import { Tooltip } from '@/components/ui/tooltip';
import { GracePeriodCard } from '@/components/billing/grace-period-card';
import { PaymentRecoveryForm } from '@/components/billing/payment-recovery-form';
import { RecoveryConfirmation } from '@/components/billing/recovery-confirmation';
import type { TeamMember } from '@tinyops/shared';

const tabs = [
  { id: 'profile', label: 'Profile', icon: User },
  { id: 'organization', label: 'Organization', icon: Building2 },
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
              updateSession({ name: previousName }).catch((e) => { console.error(e); });
              toast.success('Name reverted');
            } catch { /* best effort */ }
          },
        } : undefined,
      });
      if (payload.name) {
        updateSession({ name: result.name }).catch((e) => { console.error(e); });
      }
    } catch (e) {
      toast.error(formatErrorForUser(e));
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

      {isDirty && (
        <div className="sticky bottom-0 z-10 -mx-6 mt-4 border-t border-edge bg-surface-primary/95 backdrop-blur-sm px-6 py-3 flex items-center justify-between">
          <span className="text-xs text-content-secondary">Unsaved changes</span>
          <div className="flex gap-2">
            <Button variant="ghost" size="sm" onClick={() => { setName(initialName); setCurrentPassword(''); setNewPassword(''); setConfirmPassword(''); setShowPasswordSection(false); }}>Discard</Button>
            <Button size="sm" onClick={handleSave} disabled={!canSave || saving}>Save Changes</Button>
          </div>
        </div>
      )}
    </form>
  );
}

function OrganizationTab({ onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void }) {
  const prefersReducedMotion = useReducedMotion();
  const { canManageOrg } = usePermissions();

  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState(false);
  const [name, setName] = useState('');
  const [initialName, setInitialName] = useState('');
  const [slug, setSlug] = useState('');
  const [initialSlug, setInitialSlug] = useState('');
  const [timezone, setTimezone] = useState('');
  const [initialTimezone, setInitialTimezone] = useState('');
  const [orgId, setOrgId] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [githubAvatarUrl, setGithubAvatarUrl] = useState<string | null>(null);
  const [createdAt, setCreatedAt] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [slugStatus, setSlugStatus] = useState<'idle' | 'checking' | 'available' | 'taken' | 'error'>('idle');
  const [saving, setSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saved'>('idle');
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(false);
  const [showSlugConfirm, setShowSlugConfirm] = useState(false);
  const [tzSearch, setTzSearch] = useState('');
  const [tzOpen, setTzOpen] = useState(false);

  const slugCheckRef = useRef<ReturnType<typeof setTimeout>>();
  const slugAbortRef = useRef<AbortController>();

  const isDirty = name !== initialName || slug !== initialSlug || timezone !== initialTimezone;

  useEffect(() => { onDirtyChange?.(isDirty); }, [isDirty, onDirtyChange]);

  const loadProfile = useCallback(() => {
    setLoading(true);
    setFetchError(false);
    apiClient.getOrgProfile().then((org) => {
      if (!org?.id) {
        setFetchError(true);
        setLoading(false);
        return;
      }
      setName(org.name ?? '');
      setInitialName(org.name ?? '');
      setSlug(org.slug ?? '');
      setInitialSlug(org.slug ?? '');
      const tz = org.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
      setTimezone(tz);
      setInitialTimezone(tz);
      setOrgId(org.id);
      setAvatarUrl(org.avatarUrl ?? null);
      setGithubAvatarUrl(org.githubAvatarUrl ?? null);
      setCreatedAt(org.createdAt ?? null);
      setUpdatedAt(org.updatedAt ?? null);
      setLoading(false);
    }).catch(() => {
      setFetchError(true);
      setLoading(false);
    });
  }, []);

  useEffect(() => { loadProfile(); }, [loadProfile]);

  // Slug auto-suggestion from name
  useEffect(() => {
    if (!slugManuallyEdited && name !== initialName) {
      const suggested = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      if (suggested.length >= 3) setSlug(suggested);
    }
  }, [name, initialName, slugManuallyEdited]);

  // Slug availability check
  useEffect(() => {
    if (slug === initialSlug || slug.length < 3 || !/^[a-z0-9][a-z0-9-]*[a-z0-9]$/.test(slug)) {
      setSlugStatus('idle');
      return;
    }
    clearTimeout(slugCheckRef.current);
    slugAbortRef.current?.abort();
    slugCheckRef.current = setTimeout(async () => {
      setSlugStatus('checking');
      const controller = new AbortController();
      slugAbortRef.current = controller;
      try {
        const result = await apiClient.checkOrgSlug(slug);
        if (!controller.signal.aborted) {
          setSlugStatus(result.available ? 'available' : 'taken');
        }
      } catch {
        if (!controller.signal.aborted) setSlugStatus('error');
      }
    }, 500);
    return () => clearTimeout(slugCheckRef.current);
  }, [slug, initialSlug]);

  const canSave = isDirty && !saving && name.trim().length >= 2 && slugStatus !== 'taken';
  const isSlugDirty = slug !== initialSlug;
  const isAutoGenName = /^.+@workspace-|'s workspace-/.test(initialName);
  const displayAvatarUrl = avatarUrl || githubAvatarUrl;
  const isGithubAvatar = !avatarUrl && !!githubAvatarUrl;

  const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.userAgent);

  const handleSave = useCallback(async () => {
    if (!canSave || saving) return;
    if (isSlugDirty && !showSlugConfirm) {
      setShowSlugConfirm(true);
      return;
    }
    const previousName = initialName;
    setSaving(true);
    setShowSlugConfirm(false);
    try {
      const payload: { name?: string; slug?: string; timezone?: string } = {};
      if (name !== initialName) payload.name = name.trim();
      if (slug !== initialSlug) payload.slug = slug;
      if (timezone !== initialTimezone) payload.timezone = timezone;

      const result = await apiClient.updateOrgProfile(payload);
      setInitialName(result.name);
      setInitialSlug(result.slug);
      setInitialTimezone(result.timezone);
      setName(result.name);
      setSlug(result.slug);
      setTimezone(result.timezone);
      setSlugManuallyEdited(false);
      setSlugStatus('idle');
      setSaveStatus('saved');
      setTimeout(() => setSaveStatus('idle'), 2000);

      window.dispatchEvent(new CustomEvent('org-profile-updated', {
        detail: { name: result.name, avatarUrl },
      }));

      toast.success(payload.name ? `Organization renamed to ${result.name}` : 'Organization settings updated', {
        action: payload.name ? {
          label: 'Undo',
          onClick: async () => {
            try {
              const reverted = await apiClient.updateOrgProfile({ name: previousName });
              setName(reverted.name);
              setInitialName(reverted.name);
              window.dispatchEvent(new CustomEvent('org-profile-updated', {
                detail: { name: reverted.name, avatarUrl },
              }));
              toast.success('Name reverted');
            } catch { /* best effort */ }
          },
        } : undefined,
      });
    } catch (e: unknown) {
      if (e instanceof Error && 'status' in e && (e as { status: number }).status === 409) {
        setSlugStatus('taken');
        toast.error('This slug was just taken by another organization. Try a different one.');
      } else {
        toast.error(formatErrorForUser(e));
      }
    } finally {
      setSaving(false);
    }
  }, [canSave, saving, isSlugDirty, showSlugConfirm, name, initialName, slug, initialSlug, timezone, initialTimezone, avatarUrl]);

  const handleAvatarChange = useCallback((newUrl: string | null) => {
    setAvatarUrl(newUrl);
    window.dispatchEvent(new CustomEvent('org-profile-updated', {
      detail: { avatarUrl: newUrl },
    }));
  }, []);

  const handleDiscard = useCallback(() => {
    setName(initialName);
    setSlug(initialSlug);
    setTimezone(initialTimezone);
    setSlugManuallyEdited(false);
    setSlugStatus('idle');
    setShowSlugConfirm(false);
  }, [initialName, initialSlug, initialTimezone]);

  // Keyboard shortcut: Cmd+S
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

  // Before unload warning
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (isDirty) e.preventDefault();
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isDirty]);

  // Timezone data
  const timezoneOptions = useMemo(() => {
    try {
      const now = new Date();
      return Intl.supportedValuesOf('timeZone').map((tz) => {
        const offset = new Intl.DateTimeFormat('en', { timeZone: tz, timeZoneName: 'shortOffset' })
          .formatToParts(now).find((p) => p.type === 'timeZoneName')?.value ?? '';
        return { value: tz, label: tz.replace(/_/g, ' '), offset };
      });
    } catch {
      return [];
    }
  }, []);

  const filteredTimezones = useMemo(() => {
    if (!tzSearch) return timezoneOptions;
    const q = tzSearch.toLowerCase();
    return timezoneOptions.filter((tz) =>
      tz.label.toLowerCase().includes(q) || tz.offset.toLowerCase().includes(q)
    );
  }, [timezoneOptions, tzSearch]);

  if (loading) {
    return (
      <div className="max-w-lg space-y-8">
        <div className="space-y-2"><Skeleton className="h-6 w-48" /><Skeleton className="h-4 w-72" /></div>
        <div className="flex items-start gap-5">
          <Skeleton className="h-16 w-16 rounded-xl" />
          <div className="flex-1 space-y-3"><Skeleton className="h-4 w-32" /><Skeleton className="h-9 w-full" /></div>
        </div>
        <Skeleton className="h-20 w-full rounded-xl" />
        <div className="space-y-4"><Skeleton className="h-4 w-24" /><Skeleton className="h-9 w-full" /><Skeleton className="h-9 w-full" /></div>
      </div>
    );
  }

  if (fetchError) {
    return (
      <div className="max-w-lg flex flex-col items-center justify-center py-16 gap-3">
        <AlertTriangle className="h-8 w-8 text-warning" />
        <p className="text-sm text-content-secondary">Unable to load organization settings.</p>
        <Button variant="secondary" size="sm" onClick={loadProfile}>Try again</Button>
      </div>
    );
  }

  return (
    <div className="max-w-lg space-y-8">
      {/* Header */}
      <div>
        <h2 className="text-base font-semibold text-content-primary">Organization Settings</h2>
        <p className="text-2xs text-content-tertiary mt-1">
          {canManageOrg ? 'Manage your organization\'s identity and preferences' : 'You can view organization details. Only admins can edit.'}
        </p>
      </div>

      {/* Personalization nudge */}
      {isAutoGenName && canManageOrg && (
        <div className="rounded-xl border border-accent/20 bg-accent/[0.03] p-4 flex items-start gap-3">
          <Sparkles className="h-4 w-4 text-accent shrink-0 mt-0.5" />
          <div>
            <p className="text-sm text-content-primary">Personalize your workspace</p>
            <p className="text-2xs text-content-tertiary mt-0.5">
              Your workspace name was auto-generated. Give it a name your team will recognize.
            </p>
          </div>
        </div>
      )}

      {/* Avatar + Org Name */}
      <div className="flex items-start gap-5">
        <div className="relative group">
          {displayAvatarUrl ? (
            <img
              src={displayAvatarUrl}
              alt={`${name} avatar`}
              className="h-16 w-16 rounded-xl object-cover border border-edge ring-1 ring-edge/30"
            />
          ) : (
            <div className="flex h-16 w-16 items-center justify-center rounded-xl bg-accent/10 border border-edge">
              <Building2 className="h-6 w-6 text-accent" />
            </div>
          )}
          {canManageOrg && (
            <button
              onClick={() => setUploadModalOpen(true)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setUploadModalOpen(true); }}
              tabIndex={0}
              className="absolute inset-0 rounded-xl bg-black/50 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity flex items-center justify-center"
              aria-label="Change organization avatar"
            >
              <Camera className="h-4 w-4 text-white" />
            </button>
          )}
        </div>
        <div className="flex-1 space-y-2">
          <div className="space-y-1.5">
            <label htmlFor="org-name" className="text-xs font-medium text-content-secondary">Organization Name</label>
            <input
              id="org-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={!canManageOrg}
              className={cn(inputClass, !canManageOrg && 'cursor-not-allowed opacity-60')}
              placeholder="Your organization"
            />
          </div>
          {canManageOrg ? (
            <button
              onClick={() => setUploadModalOpen(true)}
              className="text-2xs text-accent hover:text-accent-muted transition-colors"
            >
              {displayAvatarUrl ? 'Change avatar' : 'Upload avatar'}
            </button>
          ) : isGithubAvatar ? (
            <Tooltip content="Pulled from your GitHub organization. Only admins can change the avatar.">
              <span className="text-2xs text-content-tertiary cursor-help">GitHub avatar</span>
            </Tooltip>
          ) : (
            <Tooltip content="Only admins can change the avatar">
              <span className="text-2xs text-content-tertiary cursor-help">Default avatar</span>
            </Tooltip>
          )}
        </div>
      </div>

      {/* Identity Preview Card */}
      <div
        className="rounded-xl border border-edge bg-surface-secondary/30 p-4"
        aria-label="Organization identity preview"
        aria-live="polite"
      >
        <div className="flex items-center gap-1.5 mb-3">
          <Eye className="h-3 w-3 text-content-tertiary" />
          <span className="text-2xs text-content-tertiary uppercase tracking-wider">Live preview</span>
        </div>
        <div className="flex items-center gap-8">
          <div className="flex items-center gap-2.5">
            {displayAvatarUrl ? (
              <img src={displayAvatarUrl} alt="" className="h-7 w-7 rounded-lg object-cover border border-edge/50" />
            ) : (
              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent">
                <Zap className="h-3.5 w-3.5 text-surface-primary" />
              </div>
            )}
            <span className="text-sm font-semibold text-content-primary truncate max-w-[140px]">{name || 'Your Org'}</span>
          </div>
          <div className="flex items-center gap-2 text-xs text-content-tertiary">
            <div className="h-2.5 w-2.5 rounded-full bg-success" />
            <span className="truncate max-w-[200px]">tinyops/{slug || 'slug'} — All checks passed</span>
          </div>
        </div>
      </div>

      {/* General */}
      <div className="border-t border-edge pt-6 space-y-5">
        <div>
          <h3 className="text-sm font-medium text-content-primary">General</h3>
          <p className="text-2xs text-content-tertiary mt-1">Organization identity and references</p>
        </div>

        {/* Slug */}
        <div className="space-y-1.5">
          <label htmlFor="org-slug" className="text-xs font-medium text-content-secondary">URL Slug</label>
          <div className="flex items-center">
            <span className="h-9 flex items-center px-3 rounded-l-lg bg-surface-tertiary/50 border border-r-0 border-edge text-xs text-content-tertiary whitespace-nowrap">
              tinyops.dev/org/
            </span>
            <div className="relative flex-1">
              <input
                id="org-slug"
                value={slug}
                onChange={(e) => {
                  setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''));
                  setSlugManuallyEdited(true);
                  setShowSlugConfirm(false);
                }}
                disabled={!canManageOrg}
                className={cn(inputClass, 'rounded-l-none pr-8', !canManageOrg && 'cursor-not-allowed opacity-60')}
                placeholder="acme-corp"
              />
              {canManageOrg && slugStatus !== 'idle' && (
                <span className="absolute right-2.5 top-1/2 -translate-y-1/2">
                  {slugStatus === 'checking' && <Loader2 className="h-3.5 w-3.5 animate-spin text-content-tertiary" />}
                  {slugStatus === 'available' && <Check className="h-3.5 w-3.5 text-success" />}
                  {slugStatus === 'taken' && <X className="h-3.5 w-3.5 text-danger" />}
                  {slugStatus === 'error' && <span className="text-2xs text-content-tertiary">?</span>}
                </span>
              )}
            </div>
          </div>
          <p className="text-2xs text-content-tertiary">Lowercase letters, numbers, and hyphens only.</p>
          {slugStatus === 'taken' && <p className="text-2xs text-danger">Already in use</p>}
          {slugStatus === 'error' && <p className="text-2xs text-content-tertiary">Couldn&apos;t verify availability</p>}
          {isSlugDirty && canManageOrg && (
            <div className="flex items-start gap-2 mt-2 p-3 rounded-lg bg-warning/5 border border-warning/20">
              <AlertTriangle className="h-3.5 w-3.5 text-warning shrink-0 mt-0.5" />
              <div className="text-2xs text-warning space-y-1">
                <p className="font-medium">Changing your workspace URL will affect:</p>
                <ul className="list-disc pl-4 space-y-0.5 text-warning/80">
                  <li>Commit status contexts on GitHub PRs (tinyops/{initialSlug} → tinyops/{slug})</li>
                  <li>Bookmarks and shared links containing /org/{initialSlug}</li>
                  <li>API integrations referencing this slug</li>
                </ul>
              </div>
            </div>
          )}
        </div>

        {/* Org ID */}
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-content-secondary">Organization ID</label>
          <div className="flex items-center gap-2">
            <code className="flex-1 h-9 flex items-center px-3 rounded-lg bg-surface-secondary border border-edge text-xs font-mono text-content-tertiary truncate select-all">
              {orgId}
            </code>
            <CopyButton value={orgId} />
          </div>
          <p className="text-2xs text-content-tertiary">Your unique organization identifier. Use when contacting support or integrating with the TinyOps API.</p>
        </div>

        {/* Created date */}
        {createdAt && (
          <div className="flex items-center gap-1.5 text-2xs text-content-tertiary">
            <Calendar className="h-3 w-3" />
            <span>Organization created on {new Date(createdAt).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}</span>
          </div>
        )}
      </div>

      {/* Preferences */}
      <div className="border-t border-edge pt-6 space-y-5">
        <div>
          <h3 className="text-sm font-medium text-content-primary">Preferences</h3>
          <p className="text-2xs text-content-tertiary mt-1">Organization-wide defaults</p>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="org-timezone" className="text-xs font-medium text-content-secondary">Timezone</label>
          <div className="relative">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-content-tertiary pointer-events-none" />
              <input
                id="org-timezone"
                value={tzOpen ? tzSearch : (timezoneOptions.find((tz) => tz.value === timezone)?.label ?? timezone).replace(/_/g, ' ')}
                onChange={(e) => { setTzSearch(e.target.value); if (!tzOpen) setTzOpen(true); }}
                onFocus={() => { setTzOpen(true); setTzSearch(''); }}
                onBlur={() => setTimeout(() => setTzOpen(false), 150)}
                disabled={!canManageOrg}
                className={cn(inputClass, 'pl-9', !canManageOrg && 'cursor-not-allowed opacity-60')}
                placeholder="Search timezones..."
                role="combobox"
                aria-expanded={tzOpen}
              />
            </div>
            {tzOpen && filteredTimezones.length > 0 && (
              <div className="absolute z-20 mt-1 w-full max-h-48 overflow-y-auto rounded-lg border border-edge bg-surface-primary shadow-lg">
                {filteredTimezones.slice(0, 50).map((tz) => (
                  <button
                    key={tz.value}
                    type="button"
                    onMouseDown={(e) => { e.preventDefault(); setTimezone(tz.value); setTzOpen(false); setTzSearch(''); }}
                    className={cn(
                      'w-full text-left px-3 py-2 text-xs hover:bg-surface-secondary transition-colors flex justify-between',
                      timezone === tz.value && 'text-accent',
                    )}
                  >
                    <span>{tz.label}</span>
                    <span className="text-content-tertiary">{tz.offset}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <p className="text-2xs text-content-tertiary">Used for schedule-based rules, freeze windows, and audit timestamps. You can change this anytime.</p>
        </div>
      </div>

      {/* Slug change confirmation */}
      {showSlugConfirm && (
        <div className="rounded-xl border border-warning/30 bg-warning/5 p-4 space-y-3">
          <p className="text-sm font-medium text-content-primary">You&apos;re changing your workspace URL</p>
          <div className="text-2xs text-content-secondary space-y-1">
            <p>The following will be affected:</p>
            <ul className="list-disc pl-4 space-y-0.5">
              <li>Commit status contexts on GitHub PRs (tinyops/{initialSlug} → tinyops/{slug})</li>
              <li>Any bookmarks or shared links containing /org/{initialSlug}</li>
              <li>API integrations referencing this slug</li>
            </ul>
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" onClick={() => setShowSlugConfirm(false)}>Keep current URL</Button>
            <Button size="sm" onClick={handleSave}>Change URL &amp; Save</Button>
          </div>
        </div>
      )}

      {/* Save bar */}
      {canManageOrg && (
        <div className="flex items-center gap-3 pt-2">
          <Button
            onClick={handleSave}
            size="md"
            disabled={!canSave}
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
            ) : isSlugDirty ? (
              'Save & Update URL'
            ) : (
              'Save Changes'
            )}
          </Button>
          {isDirty && (
            <span className="text-2xs text-content-tertiary">
              {isMac ? '⌘S' : 'Ctrl+S'} to save
            </span>
          )}
        </div>
      )}

      {/* Sticky unsaved bar */}
      {isDirty && canManageOrg && (
        <div className="sticky bottom-0 z-10 -mx-6 mt-4 border-t border-edge bg-surface-primary/95 backdrop-blur-sm px-6 py-3 flex items-center justify-between">
          <span className="text-xs text-content-secondary">Unsaved changes</span>
          <div className="flex gap-2">
            <Button variant="ghost" size="sm" onClick={handleDiscard}>Discard</Button>
            <Button size="sm" onClick={handleSave}>{isSlugDirty ? 'Save & Update URL' : 'Save Changes'}</Button>
          </div>
        </div>
      )}

      {updatedAt && (
        <p className="text-2xs text-content-tertiary">
          Last updated {new Date(updatedAt).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}
        </p>
      )}

      <AvatarUploadModal
        open={uploadModalOpen}
        onClose={() => setUploadModalOpen(false)}
        currentAvatarUrl={avatarUrl}
        currentGithubAvatarUrl={githubAvatarUrl}
        onAvatarChange={handleAvatarChange}
      />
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
      .catch((e) => { console.error(e); })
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
      toast.error(formatErrorForUser(e));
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
      toast.error(formatErrorForUser(e));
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
      toast.error(formatErrorForUser(e));
    }
  };

  const handleRevokeInvitation = async (id: string) => {
    try {
      await apiClient.revokeInvitation(id);
      toast.success('Invitation revoked');
      fetchTeam();
    } catch (e) {
      toast.error(formatErrorForUser(e));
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
                    try { await apiClient.resendInvitation(inv.id); toast.success('Invitation resent'); } catch (e) { toast.error(formatErrorForUser(e)); }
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
    }).catch((e) => { console.error(e); setLoaded(true); });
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
      toast.error(formatErrorForUser(e));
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
  const [orgDirty, setOrgDirty] = useState(false);

  const handleTabSwitch = (tabId: string) => {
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
            {activeTab === 'organization' && <OrganizationTab onDirtyChange={setOrgDirty} />}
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
