export type Provider = 'github' | 'vercel' | 'supabase' | 'slack' | 'email';

export type IntegrationStatus = 'active' | 'inactive' | 'error';

export interface Integration {
  id: string;
  orgId: string;
  provider: Provider;
  credentials: Record<string, unknown>;
  config: Record<string, unknown>;
  status: IntegrationStatus;
  createdAt: string;
  updatedAt: string;
}

export interface IntegrationCredentials {
  [key: string]: unknown;
}

export interface ProviderCheck {
  name: string;
  description: string;
  returnType: 'number' | 'string' | 'boolean' | 'array' | 'object';
  status?: 'live' | 'coming_soon' | 'deprecated';
}

export interface ActionParam {
  name: string;
  description: string;
  type: 'string' | 'number' | 'boolean';
  required: boolean;
}

export interface ProviderAction {
  name: string;
  description: string;
  params: ActionParam[];
}

export interface ActionResult {
  success: boolean;
  data?: unknown;
  error?: string;
}

export interface ValidateCredentialsResult {
  valid: boolean;
  enriched: IntegrationCredentials;
}

export interface GitHubRepo {
  id: number;
  fullName: string;
  name: string;
  owner: string;
  ownerAvatar: string;
  private: boolean;
  updatedAt: string;
  defaultBranch?: string;
}
