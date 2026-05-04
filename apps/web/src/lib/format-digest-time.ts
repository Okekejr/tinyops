export function formatScheduledTime(hour: number, timezone: string): string {
  const h = hour === 0 ? 12 : hour > 12 ? hour - 12 : hour;
  const period = hour < 12 ? 'AM' : 'PM';
  const tzLabel = timezone.split('/').pop()?.replace(/_/g, ' ') ?? timezone;
  return `${h} ${period} (${tzLabel})`;
}

export function formatNextDigest(
  hour: number,
  timezone: string,
  lastSentAt?: string | null,
): string {
  let showTomorrow = false;

  if (lastSentAt) {
    try {
      const sentDate = new Date(lastSentAt);
      const todayStr = new Date().toLocaleDateString('en-US', { timeZone: timezone });
      const sentStr = sentDate.toLocaleDateString('en-US', { timeZone: timezone });
      showTomorrow = todayStr === sentStr;
    } catch {
      showTomorrow = false;
    }
  }

  if (!showTomorrow) {
    try {
      const currentHour = parseInt(
        new Date().toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: timezone }),
        10,
      );
      showTomorrow = (currentHour % 24) >= hour;
    } catch {
      showTomorrow = new Date().getUTCHours() >= hour;
    }
  }

  const prefix = showTomorrow ? 'Tomorrow' : 'Today';
  return `${prefix} at ${formatScheduledTime(hour, timezone)}`;
}
