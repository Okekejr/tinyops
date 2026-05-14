export type ApiKeyScope = 'read' | 'write' | 'admin';

export interface ApiKey {
  id: string;
  orgId: string;
  createdBy: string | null;
  name: string;
  description: string | null;
  prefix: string;
  scope: ApiKeyScope;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  rateLimit: number | null;
  createdAt: string;
}

export interface CreateApiKeyInput {
  name: string;
  description?: string;
  scope: ApiKeyScope;
  expiresInDays?: number | null;
  rateLimit?: number | null;
}

export interface ApiKeyCreatedResponse {
  id: string;
  name: string;
  prefix: string;
  scope: ApiKeyScope;
  key: string;
  expiresAt: string | null;
  createdAt: string;
}
