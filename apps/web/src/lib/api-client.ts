import { getSession } from 'next-auth/react';
import type { Rule, Execution, ExecutionFilters, PaginatedResponse, DashboardAnalytics, GitHubRepo, WebhookDelivery, FreezeWindow, BusinessHoursSchedule, Policy, PolicyEvaluation, PolicyTemplate } from '@tinyops/shared';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';

export function getWebhookUrl(ruleId: string): string {
  return `${API_URL}/api/webhooks/rules/${ruleId}`;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const session = await getSession();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };

  if (session?.accessToken) {
    headers['Authorization'] = `Bearer ${session.accessToken}`;
  }


  const res = await fetch(`${API_URL}${path}`, { ...options, headers });

  if (!res.ok) {
    const error = await res.json().catch(() => ({ message: res.statusText }));
    throw new Error(error.message ?? `Request failed: ${res.status}`);
  }

  if (res.status === 204) return undefined as T;
  return res.json();
}

export const apiClient = {
  getRules: () => request<{ data: Rule[]; total: number }>('/api/rules'),
  getRule: (id: string) => request<Rule>(`/api/rules/${id}`),
  createRule: (yaml: string) =>
    request<Rule>('/api/rules', { method: 'POST', body: JSON.stringify({ yaml }) }),
  updateRule: (id: string, yaml: string) =>
    request<Rule>(`/api/rules/${id}`, { method: 'PUT', body: JSON.stringify({ yaml }) }),
  deleteRule: (id: string) => request<void>(`/api/rules/${id}`, { method: 'DELETE' }),
  toggleRule: (id: string) => request<Rule>(`/api/rules/${id}/toggle`, { method: 'POST' }),
  setRuleMode: (id: string, mode: string) =>
    request<Rule>(`/api/rules/${id}/state`, { method: 'POST', body: JSON.stringify({ mode }) }),
  testRule: (id: string) => request<unknown>(`/api/rules/${id}/test`, { method: 'POST' }),
  testWebhook: (id: string) => request<unknown>(`/api/rules/${id}/test-webhook`, { method: 'POST' }),
  getRuleDeliveries: (ruleId: string, limit = 50, offset = 0) =>
    request<WebhookDelivery[]>(`/api/rules/${ruleId}/deliveries?limit=${limit}&offset=${offset}`),
  getRuleLastDelivery: (ruleId: string) =>
    request<{ lastReceivedAt: string | null }>(`/api/rules/${ruleId}/deliveries/last`),
  rotateWebhookSecret: (ruleId: string) =>
    request<{ newSecret: string; oldSecretExpiresAt: string }>(`/api/rules/${ruleId}/rotate-secret`, { method: 'POST' }),
  setHmac: (ruleId: string, enabled: boolean) =>
    request<{ hmacSecret: string | null }>(`/api/rules/${ruleId}/hmac`, { method: 'POST', body: JSON.stringify({ enabled }) }),
  getRuleConfidence: (id: string) =>
    request<{
      mode: string;
      successCount: number;
      evaluationCount: number;
      requiredRuns: number;
      totalShadowRuns: number;
      failedRuns: number;
      lastShadowRun: string | null;
      readyToGoLive: boolean;
    }>(`/api/rules/${id}/confidence`),
  getShadowLog: (id: string, page = 1, pageSize = 20) =>
    request<{ data: Execution[]; total: number }>(`/api/rules/${id}/shadow-log?page=${page}&pageSize=${pageSize}`),
  getExecution: (id: string) => request<Execution>(`/api/executions/${id}`),
  getExecutions: (filters?: ExecutionFilters) => {
    const params = new URLSearchParams();
    if (filters?.ruleId) params.set('ruleId', filters.ruleId);
    if (filters?.status) params.set('status', filters.status);
    if (filters?.page) params.set('page', String(filters.page));
    if (filters?.pageSize) params.set('pageSize', String(filters.pageSize));
    return request<PaginatedResponse<Execution>>(`/api/executions?${params}`);
  },
  getIntegrations: () => request<unknown[]>('/api/integrations'),
  connectIntegration: (provider: string, credentials: unknown) =>
    request<unknown>(`/api/integrations/${provider}/connect`, {
      method: 'POST',
      body: JSON.stringify(credentials),
    }),
  disconnectIntegration: (provider: string) =>
    request<unknown>(`/api/integrations/${provider}/disconnect`, { method: 'POST' }),
  getGitHubRepos: (options?: { page?: number; perPage?: number; search?: string }) => {
    const params = new URLSearchParams();
    if (options?.page) params.set('page', String(options.page));
    if (options?.perPage) params.set('per_page', String(options.perPage));
    if (options?.search) params.set('search', options.search);
    return request<{ repos: GitHubRepo[]; hasMore: boolean }>(
      `/api/integrations/github/repos?${params}`,
    );
  },
  checkIntegrationHealth: (provider: string) =>
    request<{ healthy: boolean }>(`/api/integrations/${provider}/health`),
  getProviderChecks: (provider: string) =>
    request<{ name: string; description: string; returnType: string; status?: string }[]>(
      `/api/integrations/${provider}/checks`,
    ),
  getProviderActions: (provider: string) =>
    request<{ name: string; description: string; params: { name: string; description: string; type: string; required: boolean }[] }[]>(
      `/api/integrations/${provider}/actions`,
    ),
  getUsage: () => request<unknown>('/api/billing/usage'),
  getDashboardAnalytics: (period: '7d' | '30d' = '7d') =>
    request<DashboardAnalytics>(`/api/analytics/dashboard?period=${period}`),

  // PR Health Pack
  switchRepo: (newRepo: string) =>
    request<unknown>('/api/pr-health/switch-repo', {
      method: 'POST',
      body: JSON.stringify({ newRepo }),
    }),
  scanRepository: (repo: string) =>
    request<unknown>('/api/pr-health/scan', { method: 'POST', body: JSON.stringify({ repo }) }),
  activatePrHealthPack: (repo: string) =>
    request<unknown>('/api/pr-health/activate', { method: 'POST', body: JSON.stringify({ repo }) }),
  deactivatePrHealthPack: () =>
    request<{ deleted: number }>('/api/pr-health/deactivate', { method: 'POST' }),
  getPrHealthStatus: () =>
    request<unknown>('/api/pr-health/status'),
  getPrHealthScore: (repo: string) =>
    request<unknown>(`/api/pr-health/score?repo=${encodeURIComponent(repo)}`),
  getPrHealthFindings: (repo: string) =>
    request<unknown[]>(`/api/pr-health/findings?repo=${encodeURIComponent(repo)}`),
  snoozeFinding: (id: string, days: number) =>
    request<{ success: boolean }>(`/api/pr-health/findings/${id}/snooze`, { method: 'POST', body: JSON.stringify({ days }) }),
  dismissFinding: (id: string) =>
    request<{ success: boolean }>(`/api/pr-health/findings/${id}/dismiss`, { method: 'POST' }),
  updateRuleThreshold: (ruleId: string, value: number) =>
    request<{ id: string; threshold: number }>(`/api/pr-health/rules/${ruleId}/threshold`, { method: 'PUT', body: JSON.stringify({ value }) }),

  // Generic Packs
  listPacks: () => request<unknown[]>('/api/packs'),
  getPackStatus: (packId: string) =>
    request<{ packId: string; activated: boolean; ruleCount: number; missingOptionalRules: string[] }>(
      `/api/packs/${packId}/status`,
    ),
  getPackRules: (packId: string) => request<unknown[]>(`/api/packs/${packId}/rules`),
  activatePack: (packId: string, config: Record<string, unknown>) =>
    request<unknown>(`/api/packs/${packId}/activate`, {
      method: 'POST',
      body: JSON.stringify(config),
    }),
  deactivatePack: (packId: string) =>
    request<{ deleted: number }>(`/api/packs/${packId}/deactivate`, { method: 'POST' }),
  getDashboardSummary: () => request<unknown>('/api/analytics/dashboard-summary'),

  // Schedules
  getBusinessHours: () =>
    request<{ schedule: BusinessHoursSchedule | null; isEnabled: boolean }>('/api/schedules/business-hours'),
  upsertBusinessHours: (schedule: BusinessHoursSchedule) =>
    request<unknown>('/api/schedules/business-hours', { method: 'PUT', body: JSON.stringify({ schedule }) }),
  getBusinessHoursStatus: () =>
    request<{ isBusinessHours: boolean }>('/api/schedules/business-hours/status'),
  getTimezone: () =>
    request<{ timezone: string }>('/api/schedules/timezone'),
  setTimezone: (timezone: string) =>
    request<unknown>('/api/schedules/timezone', { method: 'PUT', body: JSON.stringify({ timezone }) }),

  // Freeze Windows
  getFreezeWindows: () =>
    request<FreezeWindow[]>('/api/schedules/freeze-windows'),
  createFreezeWindow: (data: { name: string; description?: string; startsAt: string; endsAt: string; isRecurring?: boolean; recurrenceRule?: unknown }) =>
    request<FreezeWindow>('/api/schedules/freeze-windows', { method: 'POST', body: JSON.stringify(data) }),
  getFreezeWindow: (id: string) =>
    request<FreezeWindow>(`/api/schedules/freeze-windows/${id}`),
  updateFreezeWindow: (id: string, data: Record<string, unknown>) =>
    request<FreezeWindow>(`/api/schedules/freeze-windows/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteFreezeWindow: (id: string) =>
    request<void>(`/api/schedules/freeze-windows/${id}`, { method: 'DELETE' }),
  endFreezeWindowEarly: (id: string) =>
    request<FreezeWindow>(`/api/schedules/freeze-windows/${id}/end`, { method: 'POST' }),
  quickFreeze: (durationMinutes: number, reason?: string) =>
    request<FreezeWindow>('/api/schedules/freeze-windows/quick', { method: 'POST', body: JSON.stringify({ durationMinutes, reason }) }),
  getFreezeStatus: () =>
    request<{ frozen: boolean; activeWindow: { id: string; name: string; endsAt: string } | null }>('/api/schedules/freeze-windows/status'),

  // Policies
  getPolicies: () => request<Policy[]>('/api/policies'),
  getPolicy: (id: string) => request<Policy & { readyToPromote: boolean }>(`/api/policies/${id}`),
  createPolicy: (input: Record<string, unknown>) =>
    request<Policy>('/api/policies', { method: 'POST', body: JSON.stringify(input) }),
  updatePolicy: (id: string, input: Record<string, unknown>) =>
    request<Policy>(`/api/policies/${id}`, { method: 'PUT', body: JSON.stringify(input) }),
  deletePolicy: (id: string) => request<void>(`/api/policies/${id}`, { method: 'DELETE' }),
  activatePolicy: (id: string) => request<Policy>(`/api/policies/${id}/activate`, { method: 'POST' }),
  deactivatePolicy: (id: string) => request<Policy>(`/api/policies/${id}/deactivate`, { method: 'POST' }),
  promotePolicy: (id: string) => request<Policy>(`/api/policies/${id}/promote`, { method: 'POST' }),
  getPolicyEvaluations: (id: string, page = 1, pageSize = 20) =>
    request<PolicyEvaluation[]>(`/api/policies/${id}/evaluations?page=${page}&pageSize=${pageSize}`),
  getPolicyTemplates: () => request<PolicyTemplate[]>('/api/policies/templates'),
  pauseAllPolicies: () => request<{ paused: boolean }>('/api/policies/pause-all', { method: 'POST' }),
  resumeAllPolicies: () => request<{ resumed: boolean }>('/api/policies/resume-all', { method: 'POST' }),

  // Violations (public)
  getViolation: (evaluationId: string) =>
    request<{
      evaluation: {
        id: string;
        repo: string;
        prNumber: number;
        sha: string;
        passed: boolean;
        enforcementLevel: string;
        conditionResults: Array<{ condition: Record<string, unknown>; passed: boolean; actualValue: unknown; message: string }>;
        statusPosted: string;
        violationMessage: string | null;
        durationMs: number | null;
        evaluatedAt: string;
      };
      policy: {
        id: string;
        name: string;
        slug: string;
        description: string | null;
        type: string;
        enforcementLevel: string;
        enforcementLabel: string;
        message: string | null;
      } | null;
    }>(`/api/violations/${evaluationId}`),
};
