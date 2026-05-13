import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'TinyOps API',
  description: 'Programmatic access to your DevOps governance workflows.',
};

export default function ApiDocsPage() {
  return (
    <div className="min-h-screen bg-surface-primary">
      <div className="mx-auto max-w-2xl px-6 py-24">
        <Link
          href="/settings?tab=api-keys"
          className="inline-flex items-center gap-1 text-xs text-content-tertiary hover:text-accent transition-colors mb-8"
        >
          ← Back to Settings
        </Link>
        <h1 className="text-3xl font-bold text-content-primary mb-4">
          TinyOps API
        </h1>
        <p className="text-content-secondary mb-8">
          Programmatic access to your DevOps governance workflows. The API is currently in development.
        </p>

        <div className="rounded-xl border border-edge bg-surface-secondary p-6 mb-8">
          <h2 className="text-lg font-semibold text-content-primary mb-4">
            Planned capabilities
          </h2>
          <ul className="space-y-3 text-sm text-content-secondary">
            <li className="flex items-start gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-accent shrink-0" />
              List, create, and manage automation rules
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-accent shrink-0" />
              Trigger rule execution programmatically
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-accent shrink-0" />
              Manage integrations and connected services
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-accent shrink-0" />
              Query analytics and execution history
            </li>
          </ul>
        </div>

        <p className="text-sm text-content-tertiary mb-6">
          This page will be updated with full documentation when available.
        </p>

        <Link
          href="/settings?tab=api-keys"
          className="inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2.5 text-sm font-medium text-surface-primary hover:bg-accent-muted transition-colors"
        >
          Get notified when API keys launch
        </Link>
      </div>
    </div>
  );
}
