import type { Provider } from '../types/integration';

export const SUPPORTED_PROVIDERS: Provider[] = ['github', 'vercel', 'supabase', 'slack', 'email'];

export const PROVIDER_DISPLAY_NAMES: Record<Provider, string> = {
  github: 'GitHub',
  vercel: 'Vercel',
  supabase: 'Supabase',
  slack: 'Slack',
  email: 'Email',
};
