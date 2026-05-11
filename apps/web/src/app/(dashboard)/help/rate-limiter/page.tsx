export const metadata = {
  title: 'Rate Limiting Help',
  description: 'How TinyOps rate limiting works, including backup methods and recovery.',
};

export default function RateLimiterHelpPage() {
  return (
    <main className="max-w-2xl mx-auto py-8 space-y-8">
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

      <hr className="border-edge" />

      <section id="policy-webhooks" className="space-y-6 scroll-mt-8 target:bg-accent/5 target:rounded-xl target:p-4 target:-m-4 transition-colors duration-1000">
        <h2 className="text-lg font-semibold text-content-primary">Policy Webhooks</h2>

        <div className="space-y-3">
          <h3 className="text-sm font-medium text-content-primary">How it works</h3>
          <p className="text-sm text-content-secondary">
            Policy webhooks are rate-limited to 120 requests per minute per organization. This protects your policy evaluation pipeline from being overwhelmed during bursts of activity.
          </p>
        </div>

        <div className="space-y-3">
          <h3 className="text-sm font-medium text-content-primary">What happens during infrastructure issues</h3>
          <p className="text-sm text-content-secondary">
            During brief infrastructure adjustments, rate limiting switches to a backup method. Some webhooks may receive a temporary 429 response with a Retry-After header. GitHub automatically retries these.
          </p>
        </div>

        <div className="space-y-3">
          <h3 className="text-sm font-medium text-content-primary">Are my webhooks lost?</h3>
          <p className="text-sm text-content-secondary">
            No webhook data is lost. During brief system adjustments, some webhooks receive a temporary 429 response with a Retry-After header. GitHub automatically retries these, and the retry is processed successfully.
          </p>
        </div>

        <div className="space-y-3">
          <h3 className="text-sm font-medium text-content-primary">Status meanings</h3>
          <div className="space-y-2">
            <div className="rounded-lg border border-edge p-3">
              <p className="text-xs font-medium text-content-primary mb-1">Rate Limited</p>
              <p className="text-xs text-content-secondary">
                You&apos;re sending more than 120 webhooks per minute. Consider reducing webhook frequency or contact support about increasing your limit.
              </p>
            </div>
            <div className="rounded-lg border border-edge p-3">
              <p className="text-xs font-medium text-content-primary mb-1">Throttled (System)</p>
              <p className="text-xs text-content-secondary">
                A brief system adjustment temporarily slowed processing. No action needed — this resolves automatically.
              </p>
            </div>
          </div>
        </div>

        <div className="space-y-3">
          <h3 className="text-sm font-medium text-content-primary">Recovery</h3>
          <p className="text-sm text-content-secondary">
            Recovery is automatic. You&apos;ll see a green banner in the dashboard when full operation is restored. In most cases you&apos;ll also receive a recovery email. If the dashboard shows healthy but you haven&apos;t received a recovery email, the system has already recovered — no action needed.
          </p>
        </div>

        <div className="space-y-3">
          <h3 className="text-sm font-medium text-content-primary">Duplicate processing</h3>
          <p className="text-sm text-content-secondary">
            During brief system updates, duplicate detection uses local memory. In rare cases, a webhook may be processed twice. This is preferable to losing webhook data.
          </p>
        </div>

        <details className="group">
          <summary className="text-sm font-medium text-content-primary cursor-pointer hover:text-accent focus:outline-none focus:text-accent focus:underline focus:ring-2 focus:ring-accent/30 rounded">
            Technical details
          </summary>
          <div className="mt-3 space-y-2 pl-4 border-l-2 border-edge">
            <p className="text-xs text-content-secondary">
              Rate limiting uses Redis for distributed counting. During brief Redis connectivity issues, a per-instance in-memory counter takes over. This may result in slightly different limits across servers.
            </p>
            <p className="text-xs text-content-secondary">
              Recovery uses a 60-second hysteresis window — the system must remain stable for 60 seconds before declaring full recovery. This prevents premature recovery notifications during flapping connections.
            </p>
          </div>
        </details>
      </section>
    </main>
  );
}
