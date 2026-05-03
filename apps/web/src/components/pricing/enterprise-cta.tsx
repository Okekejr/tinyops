import { Button } from '@/components/ui/button';

export function EnterpriseCta() {
  return (
    <section className="py-12 px-6">
      <div className="max-w-3xl mx-auto rounded-2xl border border-edge bg-gradient-to-br from-surface-secondary to-surface-primary p-6 md:p-10 text-center relative overflow-hidden">
        <div
          className="absolute inset-0 opacity-[0.03] pointer-events-none"
          style={{
            backgroundImage: 'radial-gradient(circle, rgb(var(--emerald-4)) 1px, transparent 1px)',
            backgroundSize: '24px 24px',
          }}
        />
        <h3 className="text-xl font-bold text-content-primary mb-2 relative">
          Need custom limits or compliance?
        </h3>
        <p className="text-sm text-content-tertiary mb-6 relative max-w-md mx-auto">
          Business plans include unlimited everything, SLA guarantees, and dedicated support tailored to your organization.
        </p>
        <a href="mailto:hello@tinyops.cc?subject=TinyOps%20Enterprise" className="relative inline-block">
          <Button variant="primary" size="lg">Talk to us</Button>
        </a>
      </div>
    </section>
  );
}
