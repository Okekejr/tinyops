'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { AlertTriangle, Check, Loader2, Lock, X as XIcon } from 'lucide-react';
import { useSession } from 'next-auth/react';
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { apiClient } from '@/lib/api-client';
import { cn } from '@/lib/utils';

export const inputClass =
  'w-full h-9 px-3 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all';

export function ProfileTab({ onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void }) {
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
      showErrorToast(e);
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

  const [completeDismissed, setCompleteDismissed] = useState(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('tinyops:profile-complete-dismissed') === 'true';
  });

  const completeness = useMemo(() => {
    let pct = 0;
    const hasName = name.trim().length >= 2;
    if (hasName) pct += 50;
    if (isOAuth) pct += 50;
    let hint = '';
    if (!hasName) hint = 'Set your display name';
    else if (!isOAuth && pct < 100) hint = 'Connect via GitHub or set a password';
    return { pct: Math.min(pct, 100), hint: pct >= 100 ? '' : hint };
  }, [name, isOAuth]);

  const showCompleteness = !completeDismissed && completeness.pct < 100 && !loading && !fetchError;

  const dismissCompleteness = () => {
    setCompleteDismissed(true);
    localStorage.setItem('tinyops:profile-complete-dismissed', 'true');
  };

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
      {showCompleteness && (
        <div className="flex items-center gap-4 rounded-xl border border-accent/20 bg-accent/[0.02] p-4">
          <div className="relative h-12 w-12 shrink-0">
            <svg viewBox="0 0 36 36" className="h-12 w-12 -rotate-90">
              <circle cx="18" cy="18" r="16" fill="none" stroke="rgb(var(--gray-3))" strokeWidth="2.5" />
              <motion.circle
                cx="18" cy="18" r="16" fill="none" stroke="rgb(var(--accent-raw, 52 211 153))" strokeWidth="2.5"
                strokeLinecap="round"
                strokeDasharray={100.53}
                initial={{ strokeDashoffset: 100.53 }}
                animate={{ strokeDashoffset: 100.53 * (1 - completeness.pct / 100) }}
                transition={{ duration: 0.8, ease: [0.25, 0.46, 0.45, 0.94] }}
              />
            </svg>
            <span className="absolute inset-0 flex items-center justify-center text-2xs font-bold text-content-primary">
              {completeness.pct}%
            </span>
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-content-primary">Profile {completeness.pct}% complete</p>
            {completeness.hint && <p className="text-2xs text-content-tertiary mt-0.5">{completeness.hint}</p>}
          </div>
          <button onClick={dismissCompleteness} className="text-content-tertiary hover:text-content-secondary shrink-0" aria-label="Dismiss">
            <XIcon className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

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
