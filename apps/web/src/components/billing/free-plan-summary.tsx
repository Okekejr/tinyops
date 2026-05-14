'use client';

interface FreePlanSummaryProps {
  onContinue: () => void;
}

export function FreePlanSummary({ onContinue }: FreePlanSummaryProps) {
  return (
    <div className="max-w-md mx-auto text-center space-y-4">
      <h2 className="text-lg font-medium">Your Free plan is ready</h2>
      <p className="text-sm text-muted-foreground">
        You have everything you need to protect your most important repo.
      </p>
      <div className="grid grid-cols-3 gap-3 text-center">
        <div className="p-3 rounded-lg bg-muted/50">
          <div className="text-xl font-semibold">5</div>
          <div className="text-xs text-muted-foreground">rules</div>
        </div>
        <div className="p-3 rounded-lg bg-muted/50">
          <div className="text-xl font-semibold">1</div>
          <div className="text-xs text-muted-foreground">protected repo</div>
        </div>
        <div className="p-3 rounded-lg bg-muted/50">
          <div className="text-xl font-semibold">2</div>
          <div className="text-xs text-muted-foreground">integrations</div>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Rules check every 15 minutes. Upgrade anytime for faster checks and more repos.
      </p>
      <button onClick={onContinue} className="btn-primary w-full">
        Go to dashboard
      </button>
    </div>
  );
}
