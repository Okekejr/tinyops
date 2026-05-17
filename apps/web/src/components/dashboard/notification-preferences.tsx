'use client';

import { useState, useRef, useCallback } from 'react';
import { toast } from 'sonner';
import Link from 'next/link';
import { Lock, Mail, MessageSquare, Monitor } from 'lucide-react';
import { NativeSelect } from '@/components/ui/native-select';
import { cn } from '@/lib/utils';

export interface NotificationPrefs {
  slackEnabled: boolean;
  slackChannel: string;
  emailEnabled: boolean;
  emailRecipients: string[];
  dashboardOnly: boolean;
  threshold: 'all' | 'warnings' | 'critical';
}

interface NotificationPreferencesProps {
  packId: string;
  currentPreferences: NotificationPrefs;
  onSave: (prefs: NotificationPrefs) => Promise<void>;
  slackConnected?: boolean;
  readOnly?: boolean;
}

const DEFAULT_PREFS: NotificationPrefs = {
  slackEnabled: false,
  slackChannel: '',
  emailEnabled: false,
  emailRecipients: [],
  dashboardOnly: true,
  threshold: 'warnings',
};

const thresholdOptions = [
  { value: 'all' as const, label: 'All events' },
  { value: 'warnings' as const, label: 'Warnings & critical only' },
  { value: 'critical' as const, label: 'Critical only' },
];

export function NotificationPreferences({
  packId,
  currentPreferences,
  onSave,
  slackConnected = false,
  readOnly = false,
}: NotificationPreferencesProps) {
  const [prefs, setPrefs] = useState<NotificationPrefs>(currentPreferences ?? DEFAULT_PREFS);
  const [saving, setSaving] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>();
  const latestPrefsRef = useRef(prefs);

  const persist = useCallback((next: NotificationPrefs) => {
    latestPrefsRef.current = next;
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      setSaving(true);
      try {
        await onSave(latestPrefsRef.current);
        toast.success('Notification preferences saved');
      } catch {
        toast.error('Failed to save preferences');
      } finally {
        setSaving(false);
      }
    }, 600);
  }, [onSave]);

  const update = (partial: Partial<NotificationPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...partial };
      persist(next);
      return next;
    });
  };

  return (
    <div className="space-y-4">
      <h3 className="text-sm font-medium text-content-primary">Notifications</h3>

      {/* Minimum severity */}
      <div>
        <label className="text-xs text-content-tertiary block mb-1.5">Minimum severity to notify</label>
        <NativeSelect
          value={prefs.threshold}
          onChange={(e) => update({ threshold: e.target.value as NotificationPrefs['threshold'] })}
          disabled={readOnly || saving}
          size="md"
          className="w-full"
        >
          {thresholdOptions.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </NativeSelect>
      </div>

      {/* Channels */}
      <div className="space-y-2">
        {/* Dashboard */}
        <ChannelToggle
          icon={<Monitor className="h-3.5 w-3.5" />}
          label="Dashboard"
          sublabel="Always active"
          enabled={true}
          alwaysOn
          readOnly={readOnly}
        />

        {/* Email */}
        <ChannelToggle
          icon={<Mail className="h-3.5 w-3.5" />}
          label="Email"
          sublabel={prefs.emailEnabled ? 'Enabled' : 'Disabled'}
          enabled={prefs.emailEnabled}
          onChange={(v) => update({ emailEnabled: v, dashboardOnly: !v && !prefs.slackEnabled })}
          readOnly={readOnly}
          saving={saving}
        />

        {/* Slack */}
        {slackConnected ? (
          <ChannelToggle
            icon={<MessageSquare className="h-3.5 w-3.5" />}
            label="Slack"
            sublabel={prefs.slackEnabled ? (prefs.slackChannel ? `#${prefs.slackChannel.replace(/^#+/, '')}` : 'Enabled') : 'Disabled'}
            enabled={prefs.slackEnabled}
            onChange={(v) => update({ slackEnabled: v, dashboardOnly: !v && !prefs.emailEnabled })}
            readOnly={readOnly}
            saving={saving}
          />
        ) : (
          <div className="flex items-center justify-between rounded-lg border border-edge bg-surface-secondary/50 px-3 py-2.5">
            <div className="flex items-center gap-2">
              <MessageSquare className="h-3.5 w-3.5 text-content-tertiary" />
              <span className="text-sm text-content-tertiary">Slack</span>
            </div>
            <Link href="/integrations" className="text-xs text-accent hover:text-accent-muted transition-colors">
              Connect Slack
            </Link>
          </div>
        )}
      </div>

      {readOnly && (
        <p className="text-xs text-content-tertiary flex items-center gap-1.5">
          <Lock className="h-3.5 w-3.5" /> Notification settings are view-only for your role
        </p>
      )}
      {saving && (
        <p className="text-2xs text-content-tertiary animate-pulse">Saving...</p>
      )}
    </div>
  );
}

function ChannelToggle({
  icon,
  label,
  sublabel,
  enabled,
  onChange,
  alwaysOn,
  readOnly,
  saving,
}: {
  icon: React.ReactNode;
  label: string;
  sublabel: string;
  enabled: boolean;
  onChange?: (v: boolean) => void;
  alwaysOn?: boolean;
  readOnly?: boolean;
  saving?: boolean;
}) {
  const disabled = readOnly || saving;
  return (
    <div className={cn("flex items-center justify-between rounded-lg border border-edge bg-surface-secondary px-3 py-2.5", disabled && "opacity-60")}>
      <div className="flex items-center gap-2">
        <span className="text-content-tertiary">{icon}</span>
        <div>
          <span className="text-sm text-content-primary">{label}</span>
          <span className="text-2xs text-content-tertiary ml-1.5">{sublabel}</span>
        </div>
      </div>
      {alwaysOn ? (
        <span className="text-2xs text-success font-medium">Always on</span>
      ) : (
        <button
          onClick={() => !disabled && onChange?.(!enabled)}
          disabled={disabled}
          className={cn(
            'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-200',
            enabled ? 'bg-accent' : 'bg-surface-tertiary',
            disabled && 'cursor-not-allowed opacity-50',
          )}
          role="switch"
          aria-checked={enabled}
          aria-label={`${label} notifications`}
        >
          <span
            className="block h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-200"
            style={{ transform: enabled ? 'translateX(16px)' : 'translateX(2px)' }}
          />
        </button>
      )}
    </div>
  );
}
