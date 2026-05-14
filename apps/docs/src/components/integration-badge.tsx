const PROVIDERS = {
  github: { label: 'GitHub', className: 'badge-github' },
  vercel: { label: 'Vercel', className: 'badge-vercel' },
  supabase: { label: 'Supabase', className: 'badge-supabase' },
  slack: { label: 'Slack', className: 'badge-slack' },
  email: { label: 'Email', className: 'badge-email' },
} as const;

export function IntegrationBadge({
  provider,
}: {
  provider: keyof typeof PROVIDERS;
}) {
  const { label, className } = PROVIDERS[provider];
  return <span className={`integration-badge ${className}`}>{label}</span>;
}
