export function StaleIndicator({ visible }: { visible: boolean }) {
  if (!visible) return null;
  return (
    <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-warning/5 border border-warning/20">
      <div className="h-1.5 w-1.5 rounded-full bg-warning animate-pulse" />
      <span className="text-2xs text-content-tertiary">
        Connection interrupted — retrying
      </span>
    </div>
  );
}
