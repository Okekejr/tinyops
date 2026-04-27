const DAY_ABBRS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function describeScheduleGuard(guard: Record<string, unknown>): string {
  const parts: string[] = [];
  if (guard.duringBusinessHours) parts.push('during business hours');
  const days = guard.daysOfWeek as number[] | undefined;
  if (days && days.length > 0 && days.length < 7) {
    parts.push(`on ${days.map((d) => DAY_ABBRS[d]).join(', ')}`);
  }
  if (guard.excludeFreezeWindows) parts.push('excluding freeze windows');
  return parts.length > 0 ? `Runs ${parts.join(', ')}` : 'Schedule constraints active';
}

export function getScheduleLabel(guard: Record<string, unknown>): string {
  const days = guard.daysOfWeek as number[] | undefined;
  if (guard.duringBusinessHours && days?.length === 5) return 'Mon-Fri 9-5';
  if (guard.duringBusinessHours) return 'Business hours';
  if (days && days.length > 0 && days.length < 7) {
    return days.map((d) => DAY_ABBRS[d]).join('-');
  }
  if (guard.excludeFreezeWindows) return 'Freeze-aware';
  return 'Scheduled';
}
