export interface BillingEvent {
  id: number;
  eventType: string;
  description: string;
  createdAt: string;
  stripeEventId?: string | null;
}

export interface EventGroup {
  primary: BillingEvent;
  duplicates: BillingEvent[];
}

export function detectDuplicates(events: BillingEvent[]): EventGroup[] {
  const groups: EventGroup[] = [];
  const stripeIdIndex = new Map<string, number>();

  for (const event of events) {
    if (event.stripeEventId) {
      const existingIdx = stripeIdIndex.get(event.stripeEventId);
      if (existingIdx !== undefined) {
        groups[existingIdx].duplicates.push(event);
        continue;
      }
      stripeIdIndex.set(event.stripeEventId, groups.length);
    }

    if (!event.stripeEventId) {
      const fiveMin = 5 * 60 * 1000;
      const nearMatch = groups.findIndex(g => {
        if (g.primary.stripeEventId) return false;
        if (g.primary.eventType !== event.eventType) return false;
        if (g.primary.description !== event.description) return false;
        const latestInGroup = g.duplicates.length > 0
          ? g.duplicates[g.duplicates.length - 1]
          : g.primary;
        return Math.abs(
          new Date(latestInGroup.createdAt).getTime() - new Date(event.createdAt).getTime()
        ) < fiveMin;
      });

      if (nearMatch !== -1) {
        groups[nearMatch].duplicates.push(event);
        continue;
      }
    }

    groups.push({ primary: event, duplicates: [] });
  }

  return groups;
}
