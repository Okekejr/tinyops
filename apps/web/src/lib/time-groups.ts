import type { AuditEvent } from '@tinyops/shared';
import { formatGroupLabel } from '@/lib/format-time';

interface TimeGroup {
  label: string;
  events: AuditEvent[];
}

export function groupEventsByTime(events: AuditEvent[]): TimeGroup[] {
  const groups: Map<string, AuditEvent[]> = new Map();

  for (const event of events) {
    if (!event.createdAt) continue;
    const label = formatGroupLabel(event.createdAt);

    if (!groups.has(label)) groups.set(label, []);
    groups.get(label)!.push(event);
  }

  return Array.from(groups.entries()).map(([label, events]) => ({ label, events }));
}
