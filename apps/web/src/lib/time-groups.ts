import type { AuditEvent } from '@tinyops/shared';

interface TimeGroup {
  label: string;
  events: AuditEvent[];
}

export function groupEventsByTime(events: AuditEvent[]): TimeGroup[] {
  const groups: Map<string, AuditEvent[]> = new Map();
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(today.getTime() - 86400000);

  for (const event of events) {
    if (!event.createdAt) continue;
    const eventDate = new Date(event.createdAt);
    const eventDay = new Date(eventDate.getFullYear(), eventDate.getMonth(), eventDate.getDate());

    let label: string;
    if (eventDay.getTime() === today.getTime()) {
      label = 'Today';
    } else if (eventDay.getTime() === yesterday.getTime()) {
      label = 'Yesterday';
    } else {
      label = eventDay.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    }

    if (!groups.has(label)) groups.set(label, []);
    groups.get(label)!.push(event);
  }

  return Array.from(groups.entries()).map(([label, events]) => ({ label, events }));
}
