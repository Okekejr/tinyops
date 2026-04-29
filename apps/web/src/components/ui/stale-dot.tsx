export function StaleDot({ visible }: { visible: boolean }) {
  if (!visible) return null;
  return (
    <div
      className="h-1.5 w-1.5 rounded-full bg-warning animate-pulse"
      role="status"
      aria-label="Data may be outdated"
    />
  );
}
