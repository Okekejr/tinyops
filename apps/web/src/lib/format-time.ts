const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const WEEK = 604_800_000;

function toDate(date: string | number | Date | null | undefined): Date {
  if (!date) return new Date(0);
  if (date instanceof Date) return date;
  if (typeof date === 'number') return new Date(date);
  if (typeof date === 'string') return new Date(date);
  return new Date(0);
}

export function formatRelativeFromEpoch(epochMs: number | null | undefined): string | null {
  if (!epochMs || epochMs <= 0) return null;
  return formatRelative(new Date(epochMs));
}

export function formatRelative(date: string | number | Date | null | undefined): string {
  if (!date) return '—';
  const d = toDate(date);
  if (isNaN(d.getTime())) return '—';
  const now = Date.now();
  const diff = now - d.getTime();

  if (diff < MINUTE) return 'just now';
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)}m ago`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)}h ago`;
  if (diff < WEEK) return `${Math.floor(diff / DAY)}d ago`;

  return formatShort(d);
}

export function formatShort(date: string | number | Date): string {
  const d = toDate(date);
  if (isNaN(d.getTime())) return '—';
  const now = new Date();
  const sameYear = d.getFullYear() === now.getFullYear();

  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

export function formatFull(date: string | number | Date): string {
  const d = toDate(date);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

export function formatWithTime(date: string | number | Date): string {
  const d = toDate(date);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatTooltip(date: string | number | Date): string {
  const d = toDate(date);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  });
}

export function formatFuture(date: Date | null): string {
  if (!date || isNaN(date.getTime())) return 'Unknown';
  const diffMs = date.getTime() - Date.now();
  if (diffMs < 0) return 'Now';
  const diffMin = Math.floor(diffMs / MINUTE);
  if (diffMin < 60) return `in ${diffMin}m`;
  const diffHr = Math.floor(diffMs / HOUR);
  if (diffHr < 24) return `in ${diffHr}h`;
  const diffDays = Math.floor(diffMs / DAY);
  return `in ${diffDays}d`;
}

export function formatGroupLabel(date: string | number | Date): string {
  const d = toDate(date);
  if (isNaN(d.getTime())) return '—';
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(today.getTime() - DAY);
  const eventDay = new Date(d.getFullYear(), d.getMonth(), d.getDate());

  if (eventDay.getTime() === today.getTime()) return 'Today';
  if (eventDay.getTime() === yesterday.getTime()) return 'Yesterday';
  return formatShort(d);
}

export type TimeRemainingFormat = 'prefix' | 'suffix' | 'bare';

export function formatTimeRemaining(
  expiresAt: string | Date | undefined,
  format: TimeRemainingFormat = 'suffix',
): string {
  if (!expiresAt) return 'No expiry set';
  const d = toDate(expiresAt);
  if (isNaN(d.getTime())) return 'Unknown';
  const diff = d.getTime() - Date.now();
  if (diff <= 0) return 'Expired';
  const hours = Math.floor(diff / HOUR);
  const mins = Math.floor((diff % HOUR) / MINUTE);

  let timeStr: string;
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    timeStr = `${days}d ${hours % 24}h`;
  } else if (hours > 0) {
    timeStr = `${hours}h ${mins}m`;
  } else {
    timeStr = `${mins}m`;
  }

  if (format === 'prefix') return `Expires in ${timeStr}`;
  if (format === 'bare') return timeStr;
  return `${timeStr} remaining`;
}
