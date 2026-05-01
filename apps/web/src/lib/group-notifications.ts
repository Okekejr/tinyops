import type { Notification } from '@/hooks/use-notifications';

export interface GroupedNotification {
  latest: Notification;
  count: number;
  items: Notification[];
  hasUnread: boolean;
}

const ONE_HOUR_MS = 3_600_000;

export function groupNotifications(items: Notification[]): GroupedNotification[] {
  const groups: Notification[][] = [];
  const keyToGroupIdx = new Map<string, number>();

  for (const item of items) {
    if (!item.resourceType || !item.resourceId) {
      groups.push([item]);
      continue;
    }
    const key = `${item.resourceType}:${item.resourceId}`;
    const existingIdx = keyToGroupIdx.get(key);
    if (existingIdx !== undefined) {
      const existing = groups[existingIdx];
      const latestTime = new Date(existing[0].createdAt).getTime();
      const thisTime = new Date(item.createdAt).getTime();
      if (Math.abs(latestTime - thisTime) <= ONE_HOUR_MS) {
        existing.push(item);
        continue;
      }
    }
    keyToGroupIdx.set(key, groups.length);
    groups.push([item]);
  }

  return groups.map((group) => ({
    latest: group[0],
    count: group.length,
    items: group,
    hasUnread: group.some((n) => !n.readAt),
  }));
}

export function getDateLabel(dateStr: string): string {
  const date = new Date(dateStr);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const weekAgo = new Date(today);
  weekAgo.setDate(weekAgo.getDate() - 7);

  if (date >= today) return 'Today';
  if (date >= yesterday) return 'Yesterday';
  if (date >= weekAgo) return 'This week';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function groupByDate(groups: GroupedNotification[]): Array<{ label: string; groups: GroupedNotification[] }> {
  const sections: Array<{ label: string; groups: GroupedNotification[] }> = [];
  let currentLabel = '';

  for (const group of groups) {
    const label = getDateLabel(group.latest.createdAt);
    if (label !== currentLabel) {
      currentLabel = label;
      sections.push({ label, groups: [] });
    }
    sections[sections.length - 1].groups.push(group);
  }

  return sections;
}
