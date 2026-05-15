'use client';

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useReducedMotion } from 'framer-motion';
import {
  AlertTriangle,
  Building2,
  Calendar,
  Camera,
  Check,
  Eye,
  Loader2,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';
import { formatFull, formatShort } from '@/lib/format-time';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { apiClient } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { usePermissions } from '@/hooks/use-permissions';
import { AvatarUploadModal } from '@/components/settings/avatar-upload-modal';
import { CopyButton } from '@/components/ui/copy-button';
import { Tooltip } from '@/components/ui/tooltip';
import { LogoMark } from '@/components/brand/logo';
import { inputClass } from '@/components/settings/profile-tab';
import { InlineError } from '@/components/ui/inline-error';

export function OrganizationTab({ onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void }) {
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
  const [showCollapseHint, setShowCollapseHint] = useState(false);

  const slugCheckRef = useRef<ReturnType<typeof setTimeout>>();
  const slugAbortRef = useRef<AbortController>();
  const collapseHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  useEffect(() => {
    if (!slugManuallyEdited && name !== initialName) {
      const suggested = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      if (suggested.length >= 3) setSlug(suggested);
    }
  }, [name, initialName, slugManuallyEdited]);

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

  const isSlugDirty = slug !== initialSlug;
  const isSlugValid = slug.length >= 3 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(slug);
  const canSave = isDirty && !saving && name.trim().length >= 2 && slugStatus !== 'taken' && (!isSlugDirty || isSlugValid);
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
        duration: 8000,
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
        toast.error(`This URL was just claimed. Your workspace is still at ${initialSlug}. Try a different one.`);
      } else {
        showErrorToast(e);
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
      if (isDirty) e.preventDefault();
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isDirty]);

  useEffect(() => {
    return () => { if (collapseHintTimerRef.current) clearTimeout(collapseHintTimerRef.current); };
  }, []);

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
      <InlineError
        message="Unable to load organization settings"
        detail="Check your connection and try again."
        onRetry={loadProfile}
        className="max-w-lg"
      />
    );
  }

  return (
    <div className="max-w-lg space-y-8">
      <div>
        <h2 className="text-base font-semibold text-content-primary">Organization Settings</h2>
        <p className="text-2xs text-content-tertiary mt-1">
          {canManageOrg ? 'Manage your organization\'s identity and preferences' : 'You can view organization details. Only admins can edit.'}
        </p>
      </div>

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
              <LogoMark size="sm" />
            )}
            <span className="text-sm font-semibold text-content-primary truncate max-w-[140px]">{name || 'Your Org'}</span>
          </div>
          <div className="flex items-center gap-2 text-xs text-content-tertiary">
            <div className="h-2.5 w-2.5 rounded-full bg-success" />
            <span className="truncate max-w-[200px]">tinyops/{slug || 'slug'} — All checks passed</span>
          </div>
        </div>
      </div>

      <div className="border-t border-edge pt-6 space-y-5">
        <div>
          <h3 className="text-sm font-medium text-content-primary">General</h3>
          <p className="text-2xs text-content-tertiary mt-1">Organization identity and references</p>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="org-slug" className="text-xs font-medium text-content-secondary">URL Slug</label>
          <div className="flex items-center">
            <span className="h-9 flex items-center px-3 rounded-l-lg bg-surface-tertiary/50 border border-r-0 border-edge text-xs text-content-tertiary whitespace-nowrap">
              tinyops.cc/org/
            </span>
            <div className="relative flex-1">
              <input
                id="org-slug"
                value={slug}
                onChange={(e) => {
                  const raw = e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '');
                  const cleaned = raw.replace(/-{2,}/g, '-');
                  if (cleaned !== raw) {
                    setShowCollapseHint(true);
                    if (collapseHintTimerRef.current) clearTimeout(collapseHintTimerRef.current);
                    collapseHintTimerRef.current = setTimeout(() => setShowCollapseHint(false), 3000);
                  }
                  setSlug(cleaned);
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
          <p className="text-2xs text-content-tertiary">Lowercase letters, numbers, and hyphens. Minimum 3 characters.</p>
          {slug !== initialSlug && slug.length > 0 && slug.length < 3 && (
            <p className="text-2xs text-content-tertiary mt-1">
              {3 - slug.length} more character{3 - slug.length > 1 ? 's' : ''} needed
            </p>
          )}
          {slug.length >= 3 && !/^[a-z0-9][a-z0-9-]*[a-z0-9]$/.test(slug) && slug !== initialSlug && (
            <p className="text-2xs text-warning mt-1">
              Must start and end with a letter or number
            </p>
          )}
          {showCollapseHint && (
            <p className="text-xs text-content-tertiary mt-1 animate-in fade-in duration-150">
              Consecutive hyphens merged automatically
            </p>
          )}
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

        {createdAt && (
          <div className="flex items-center gap-1.5 text-2xs text-content-tertiary">
            <Calendar className="h-3 w-3" />
            <span>Organization created on {formatFull(createdAt)}</span>
          </div>
        )}
      </div>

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

        <div className="space-y-1.5 pt-2">
          <span className="text-xs font-medium text-content-secondary">Team</span>
          <a href="/team" className="flex items-center gap-2 text-xs text-accent hover:underline">
            Manage team members →
          </a>
        </div>
      </div>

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
          Last updated {formatShort(updatedAt)}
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
