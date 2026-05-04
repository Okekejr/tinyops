export default function RateLimiterHelpPage() {
  return (
    <div className="max-w-2xl mx-auto py-8 space-y-8">
      <h1 className="text-xl font-semibold text-content-primary">Rate Limiting: Backup Method</h1>

      <section className="space-y-3">
        <h2 className="text-sm font-medium text-content-primary">What does &quot;backup method&quot; mean?</h2>
        <p className="text-sm text-content-secondary">
          When our caching service has a brief interruption, rate limits continue to be enforced using a local backup method. Your webhooks keep processing normally.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-medium text-content-primary">Do I need to do anything?</h2>
        <p className="text-sm text-content-secondary">
          No. This resolves automatically, typically within a few minutes.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-medium text-content-primary">Will I lose any webhooks?</h2>
        <p className="text-sm text-content-secondary">
          No. All webhooks continue to be received and processed. Rate limits may be slightly more lenient during this period because each server tracks limits independently.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-medium text-content-primary">How will I know when it&apos;s resolved?</h2>
        <p className="text-sm text-content-secondary">
          You&apos;ll see a green &quot;All systems operating normally&quot; confirmation in your dashboard, and you&apos;ll receive an email notification.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-medium text-content-primary">What does &quot;Throttled (System)&quot; mean in my delivery log?</h2>
        <p className="text-sm text-content-secondary">
          During a brief system update, some deliveries may be temporarily slowed. These are marked as &quot;Throttled (System)&quot; rather than &quot;Rate Limited&quot; to distinguish from normal rate limiting. No action is needed.
        </p>
      </section>
    </div>
  );
}
