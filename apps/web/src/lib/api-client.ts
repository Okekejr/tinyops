import { getSession } from 'next-auth/react';
import type { Rule, RuleResponse, Execution, ExecutionFilters, PaginatedResponse, DashboardAnalytics, DashboardSummary, PackAnalytics, HeartbeatResponse, AnalyticsPeriod, GitHubRepo, WebhookDelivery, FreezeWindow, BusinessHoursSchedule, Policy, PolicyEvaluation, PolicyTemplate, PolicySummary, DryRunResult, BulkAction, BulkActionResult, AuditEvent, TeamMember, OrgScanResult, ScanStatusResponse, SwitchStatusResponse, PrScanStatusResponse, ErrorCode, PolicyWebhookStatus, PolicyWebhookDelivery, PolicyWebhookDeliveryStats, Finding, ValidationWarning, SuggestionAcceptResponse } from '@tinyops/shared';
import { env } from '@/env';

const API_URL = env.NEXT_PUBLIC_API_URL;

type ConnectionListener = { onSuccess: () => void; onFailure: () => void };
let connectionListener: ConnectionListener | null = null;

export function setConnectionListener(listener: ConnectionListener | null) {
  connectionListener = listener;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public details?: Record<string, unknown>,
    public code?: ErrorCode,
    public requestId?: string,
    public recoverable?: boolean,
    public recoveryHint?: string,
    public recoveryUrl?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function getWebhookUrl(ruleId: string): string {
  return `${API_URL}/api/webhooks/rules/${ruleId}`;
}

const DEFAULT_TIMEOUT_MS = 15_000;

const SESSION_CACHE_TTL_MS = 5_000;

type SessionResult = Awaited<ReturnType<typeof getSession>>;

let sessionCache: { session: SessionResult; expiresAt: number } | null = null;
let pendingSessionPromise: Promise<SessionResult> | null = null;
let cacheGeneration = 0;

async function getCachedSession(): Promise<SessionResult> {
  if (sessionCache && Date.now() < sessionCache.expiresAt) {
    return sessionCache.session;
  }
  if (pendingSessionPromise) {
    return pendingSessionPromise;
  }
  const gen = cacheGeneration;
  pendingSessionPromise = getSession()
    .then((session) => {
      if (cacheGeneration === gen) {
        sessionCache = { session, expiresAt: Date.now() + SESSION_CACHE_TTL_MS };
      }
      pendingSessionPromise = null;
      return session;
    })
    .catch((err) => {
      pendingSessionPromise = null;
      throw err;
    });
  return pendingSessionPromise;
}

export function invalidateSessionCache() {
  sessionCache = null;
  pendingSessionPromise = null;
  cacheGeneration++;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const session = await getCachedSession();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };

  if (session?.accessToken) {
    headers['Authorization'] = `Bearer ${session.accessToken}`;
  }

  const timeoutSignal = AbortSignal.timeout(DEFAULT_TIMEOUT_MS);
  const signal = options.signal
    ? AbortSignal.any([options.signal, timeoutSignal])
    : timeoutSignal;

  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { ...options, headers, signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'TimeoutError') {
      connectionListener?.onFailure();
      throw new ApiError(
        'The server didn\'t respond in time. Your request may still be processing. Please check the current status before retrying.',
        408,
      );
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    connectionListener?.onFailure();
    throw err;
  }

  if (!res.ok) {
    if (res.status >= 500) connectionListener?.onFailure();
    else connectionListener?.onSuccess();
    if (res.status === 401) {
      invalidateSessionCache();
    }
    const data = await res.json().catch(() => ({ message: res.statusText }));
    throw new ApiError(
      data.message ?? `Request failed: ${res.status}`,
      res.status,
      data.details,
      data.code,
      data.requestId,
      data.recoverable,
      data.recoveryHint,
      data.recoveryUrl,
    );
  }

  connectionListener?.onSuccess();
  if (res.status === 204) return undefined as T;
  if (res.headers?.get('content-length') === '0') return null as T;
  return res.json();
}

export const apiClient = {
  // Organization
  getOrgProfile: () =>
    request<{
      id: string;
      name: string;
      slug: string;
      plan: string;
      timezone: string;
      githubAvatarUrl: string | null;
      avatarUrl: string | null;
      createdAt: string;
      updatedAt: string;
    }>('/api/org/profile'),

  getOrgStats: () =>
    request<{ ruleCount: number; executionCount: number; integrationCount: number; teamMemberCount: number; policyCount: number }>('/api/org/stats'),

  getOrgDeletionStatus: () =>
    request<{ isPendingDeletion: boolean; scheduledAt: string | null; deletesAt: string | null; initiatedBy: string | null }>('/api/org/deletion-status'),

  initiateOrgDeletion: (confirmName: string, reasons?: { slug: string; detail?: string }) =>
    request<{ deletesAt: string; message: string }>('/api/org/delete', {
      method: 'POST',
      body: JSON.stringify({ confirmName, reasons }),
    }),

  cancelOrgDeletion: () =>
    request<{ message: string }>('/api/org/cancel-deletion', {
      method: 'POST',
    }),

  getAccountDeletionStatus: () =>
    request<{
      isPendingDeletion: boolean;
      scheduledAt: string | null;
      deletesAt: string | null;
      canDelete: boolean;
      blockingOrgs: Array<{ id: string; name: string; memberCount: number; ownerSince: string; hasAdmins: boolean }>;
      hasActiveToken: boolean;
      tokenExpiresAt: string | null;
    }>('/api/auth/account/deletion-status'),

  completeOnboarding: () =>
    request<{ success: boolean }>('/api/auth/account/complete-onboarding', {
      method: 'POST',
    }),

  requestAccountDeletion: (reasons?: { slug: string; detail?: string }) =>
    request<{ email: string }>('/api/auth/account/request-deletion', {
      method: 'POST',
      body: JSON.stringify({ reasons }),
    }),

  confirmAccountDeletion: (token: string) =>
    request<{ deletesAt: string }>('/api/auth/account/confirm-deletion', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),

  cancelAccountDeletion: () =>
    request<{ message: string }>('/api/auth/account/cancel-deletion', {
      method: 'POST',
    }),

  resendDeletionEmail: () =>
    request<{ sentAt: string; expiresAt: string }>('/api/auth/account/resend-deletion-email', {
      method: 'POST',
    }),

  updateOrgProfile: (data: { name?: string; slug?: string; timezone?: string }) =>
    request<{ id: string; name: string; slug: string; timezone: string }>('/api/org/profile', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  getAvatarUploadUrl: (contentType: string) =>
    request<{ uploadUrl: string; key: string; publicUrl: string }>('/api/org/avatar/presign', {
      method: 'POST',
      body: JSON.stringify({ contentType }),
    }),

  confirmAvatarUpload: (key: string) =>
    request<{ avatarUrl: string }>('/api/org/avatar', {
      method: 'PATCH',
      body: JSON.stringify({ key }),
    }),

  deleteOrgAvatar: () =>
    request<{ success: boolean }>('/api/org/avatar', { method: 'DELETE' }),

  checkOrgSlug: (slug: string) =>
    request<{ available: boolean }>(`/api/org/check-slug?slug=${encodeURIComponent(slug)}`),

  uploadToPresignedUrl: (
    url: string,
    blob: Blob,
    contentType: string,
    onProgress?: (pct: number) => void,
  ): Promise<void> => {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', url);
      xhr.setRequestHeader('Content-Type', contentType);
      if (onProgress) {
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
        };
      }
      xhr.onload = () => {
        xhr.status >= 200 && xhr.status < 300
          ? resolve()
          : reject(new Error(`Upload failed: ${xhr.status}`));
      };
      xhr.onerror = () => reject(new Error('Upload failed: network error'));
      xhr.send(blob);
    });
  },

  // Profile
  getProfile: () =>
    request<{ userId: string; orgId: string; orgRole: string; name: string | null; email: string | null; avatarUrl: string | null; isOAuth: boolean }>('/api/auth/profile'),
  updateProfile: (data: { name?: string; currentPassword?: string; newPassword?: string }) =>
    request<{ id: string; name: string; email: string }>('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  invalidateSessions: () =>
    request<{ success: boolean; revokedCount: number; message: string }>('/api/auth/invalidate-sessions', { method: 'POST' }),
  getSecurityConfig: () =>
    request<{ enabled: boolean; tokenRejectionThreshold: number; notifyRoles: ('owner' | 'admin')[]; alertCooldownHours: number }>('/api/auth/security-config'),
  updateSecurityConfig: (data: { enabled?: boolean; tokenRejectionThreshold?: number; notifyRoles?: ('owner' | 'admin')[]; alertCooldownHours?: number }) =>
    request<{ enabled: boolean; tokenRejectionThreshold: number; notifyRoles: ('owner' | 'admin')[]; alertCooldownHours: number }>('/api/auth/security-config', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  listSessions: () =>
    request<{ id: string; deviceName: string | null; browser: string | null; os: string | null; ip: string | null; lastActiveAt: string; createdAt: string; isCurrent: boolean }[]>('/api/auth/sessions'),
  revokeSession: (sessionId: string) =>
    request<{ success: boolean }>(`/api/auth/sessions/${sessionId}`, { method: 'DELETE' }),
  getAuthHealthStatus: () =>
    request<{ status: 'healthy' | 'degraded'; lastDbCheck: string; lastRedisCheck: string }>('/api/auth/health-status'),
  getCleanupHealth: () =>
    request<{ status: 'operational' | 'delayed' | 'unknown'; lastRunAt: string | null; lastCleaned: number | null; timedOut: boolean; message: string }>('/api/auth/cleanup-health'),
  adminListSessions: (userId: string) =>
    request<{ id: string; deviceName: string | null; browser: string | null; os: string | null; ip: string | null; lastActiveAt: string; createdAt: string; isCurrent: boolean }[]>(`/api/auth/admin/sessions/${userId}`),
  adminRevokeSession: (userId: string, sessionId: string) =>
    request<{ success: boolean }>(`/api/auth/admin/sessions/${userId}/${sessionId}`, { method: 'DELETE' }),
  adminInvalidateUserSessions: (userId: string) =>
    request<{ success: boolean; revokedCount: number }>(`/api/auth/admin/invalidate-sessions/${userId}`, { method: 'POST' }),

  getRules: (opts?: { signal?: AbortSignal }) =>
    request<{ data: RuleResponse[]; total: number; warnings?: ValidationWarning[] }>('/api/rules', { signal: opts?.signal }),
  getRuleEvaluations: (ruleId: string, limit?: number, before?: string) => {
    const params = new URLSearchParams();
    if (limit) params.set('limit', String(limit));
    if (before) params.set('before', before);
    const qs = params.toString();
    return request<{ evaluations: Array<{
      id: string;
      status: string;
      mode: string;
      conditionResult: boolean | null;
      conditionData: unknown;
      actionResult: unknown;
      error: string | null;
      durationMs: number | null;
      startedAt: string;
      completedAt: string | null;
    }> }>(`/api/rules/${ruleId}/evaluations${qs ? `?${qs}` : ''}`);
  },

  getRuleHealthCounts: () => request<{ failing: number; disabled: number; total: number }>('/api/rules/health-counts'),
  getRule: (id: string) => request<RuleResponse>(`/api/rules/${id}`),
  createRule: (yaml: string) =>
    request<RuleResponse>('/api/rules', { method: 'POST', body: JSON.stringify({ yaml }) }),
  updateRule: (id: string, yaml: string) =>
    request<RuleResponse & { warnings?: Array<{ code: string; message: string }> }>(`/api/rules/${id}`, { method: 'PUT', body: JSON.stringify({ yaml }) }),
  deleteRule: (id: string) => request<void>(`/api/rules/${id}`, { method: 'DELETE' }),
  toggleRule: (id: string) => request<RuleResponse & { warnings?: Array<{ code: string; message: string }> }>(`/api/rules/${id}/toggle`, { method: 'POST' }),
  setRuleMode: (id: string, mode: string) =>
    request<RuleResponse & { warnings?: Array<{ code: string; message: string }> }>(`/api/rules/${id}/state`, { method: 'POST', body: JSON.stringify({ mode }) }),
  retryRuleRegistration: (id: string) => request<unknown>(`/api/rules/${id}/retry-scheduler`, { method: 'POST' }),
  testRule: (id: string) => request<unknown>(`/api/rules/${id}/test`, { method: 'POST' }),
  testWebhook: (id: string) => request<unknown>(`/api/rules/${id}/test-webhook`, { method: 'POST' }),
  getRuleDeliveries: (ruleId: string, limit = 50, offset = 0) =>
    request<WebhookDelivery[]>(`/api/rules/${ruleId}/deliveries?limit=${limit}&offset=${offset}`),
  getRuleLastDelivery: (ruleId: string) =>
    request<{ lastReceivedAt: string | null }>(`/api/rules/${ruleId}/deliveries/last`),
  getRuleDeliveriesBatch: (ruleIds: string[], signal?: AbortSignal) =>
    request<Record<string, string | null>>('/api/rules/deliveries/batch', {
      method: 'POST',
      body: JSON.stringify({ ruleIds }),
      signal,
    }),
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
  getExecutions: (filters?: ExecutionFilters & { repo?: string; mode?: string }) => {
    const params = new URLSearchParams();
    if (filters?.ruleId) params.set('ruleId', filters.ruleId);
    if (filters?.status) params.set('status', filters.status);
    if (filters?.mode) params.set('mode', filters.mode);
    if (filters?.repo) params.set('repo', filters.repo);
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
  getIntegrationHealthOverview: () =>
    request<{
      overall: 'healthy' | 'degraded' | 'critical' | 'unknown';
      integrations: Array<{ provider: string; healthy: boolean | null; lastCheckedAt: number | null }>;
      recentIncidents: Array<{ provider: string; fromHealthy: boolean; toHealthy: boolean; createdAt: string; trigger: string }>;
      uptimePercent30d: number;
      perProviderUptime?: Record<string, number>;
    }>('/api/integrations/health/overview'),
  checkIntegrationHealth: (provider: string) =>
    request<{ healthy: boolean; checkedAt: number }>(`/api/integrations/${provider}/health`),
  forceCheckIntegrationHealth: (provider: string) =>
    request<{ healthy: boolean; checkedAt: number; transitionDetected: boolean; previousStatus?: boolean }>(`/api/integrations/${provider}/health/check`, { method: 'POST' }),
  getHealthTransitions: (provider: string, limit?: number) =>
    request<Array<{
      id: string;
      orgId: string;
      provider: string;
      fromHealthy: boolean;
      toHealthy: boolean;
      trigger: string;
      notificationSent: boolean;
      createdAt: string;
    }>>(`/api/integrations/${provider}/health-transitions${limit ? `?limit=${limit}` : ''}`),
  verifyIntegration: (provider: string) =>
    request<{ verified: boolean; provider: string }>(`/api/integrations/${provider}/verify`),
  getIntegrationDependencies: (provider: string) =>
    request<{ rules: number; schedules: number }>(`/api/integrations/${provider}/dependencies`),
  getIntegrationDependencyDetails: (provider: string) =>
    request<{
      rules: { id: string; name: string; mode: string; hasSchedule: boolean }[];
      schedules: number;
    }>(`/api/integrations/${provider}/dependencies/details`),
  startScan: (signal?: AbortSignal) =>
    request<{ scanId: string; status: 'running' | 'completed' | 'cached' }>('/api/integrations/github/scan-org', { method: 'POST', signal }),
  checkScanPermissions: () =>
    request<{ canScan: boolean; scopeIssue?: string; adminIssue?: boolean }>('/api/integrations/github/scan-permissions'),
  pollScanState: async (): Promise<ScanStatusResponse> => {
    return request<ScanStatusResponse>('/api/integrations/github/scan-progress');
  },
  cancelOrgScan: () =>
    request<{ cancelled: boolean; forced: boolean }>('/api/integrations/github/scan-cancel', { method: 'POST' }),
  invalidateScanCache: () =>
    request<{ invalidated: boolean }>('/api/integrations/github/scan-cache/invalidate', { method: 'POST' }),
  getScanStatus: () =>
    request<{ lastScanAt: string | null; repoCount: number }>('/api/integrations/github/scan-status'),
  previewCheck: (provider: string, check: string, repo?: string, channel?: string) => {
    const params = new URLSearchParams({ check });
    if (repo) params.set('repo', repo);
    if (channel) params.set('channel', channel);
    return request<{ value: unknown; error?: string; fetchedAt: string }>(
      `/api/integrations/${provider}/preview-check?${params.toString()}`,
    );
  },

  getProviderChecks: (provider: string) =>
    request<{ name: string; description: string; returnType: string; status?: string }[]>(
      `/api/integrations/${provider}/checks`,
    ),
  getProviderActions: (provider: string) =>
    request<{ name: string; description: string; params: { name: string; description: string; type: string; required: boolean }[] }[]>(
      `/api/integrations/${provider}/actions`,
    ),
  getUsage: () => request<unknown>('/api/billing/usage'),

  getBillingStatus: () =>
    request<{
      orgId: string;
      plan: string;
      paymentStatus: 'active' | 'past_due' | 'unpaid';
      paymentFailedAt: string | null;
      paymentFailAttempts: number;
      downgradeNotifiedAt: string | null;
      isBillingManager: boolean;
      hasStripeCustomer: boolean;
      hasActiveSubscription: boolean;
      stripeConfigured: boolean;
      billingInterval: 'month' | 'year' | null;
      usage: {
        plan: string;
        rules: { used: number; limit: number };
        executionsPerDay: { used: number; limit: number };
        integrations: { used: number; limit: number };
        teamMembers: { used: number; limit: number };
      };
      trialEligible: boolean;
      trialEndsAt: string | null;
      rulesRestored: { restoredCount: number; byMode: Record<string, number>; schedulerFailures?: Array<{ id: string; name: string }>; restoredAt?: string } | null;
      firstExecutionSinceRestore: { ruleName: string } | null;
      rulesRestorationFailedAt: string | null;
      recoveryTimeline: {
        paymentFailedAt: string | null;
        paymentRecoveredAt: string | null;
        rulesRestoringAt: string | null;
        rulesRestoredAt: string | null;
        failedAt: string | null;
      } | null;
    }>('/api/billing/status'),

  restoreRules: () =>
    request<{ restoredCount: number; byMode: Record<string, number>; schedulerFailures: Array<{ id: string; name: string }> }>('/api/billing/restore-rules', { method: 'POST' }),

  getWebhookStatus: () =>
    request<import('@tinyops/shared').BillingWebhookStatus>('/api/billing/webhook-status'),

  getBillingEvents: (cursor?: number) =>
    request<{
      events: { id: number; eventType: string; description: string; createdAt: string }[];
      hasMore: boolean;
      nextCursor?: number;
    }>(`/api/billing/events${cursor ? `?cursor=${cursor}` : ''}`),

  syncBillingWithStripe: () =>
    request<{ synced: boolean; changes: { field: string; from: string; to: string }[] }>('/api/billing/sync', { method: 'POST' }),

  createPortalSession: () =>
    request<{ url: string }>('/api/billing/portal', { method: 'POST' }),

  createCheckoutSession: (priceId: string, options?: { withTrial?: boolean; successUrl?: string }) =>
    request<{ url: string }>('/api/billing/checkout', {
      method: 'POST',
      body: JSON.stringify({ priceId, ...options }),
    }),

  markDowngradeNotified: () =>
    request<void>('/api/billing/downgrade-notified', { method: 'POST' }),
  getDashboardAnalytics: (period: AnalyticsPeriod = '7d', repo?: string) => {
    const params = new URLSearchParams({ period });
    if (repo) params.set('repo', repo);
    return request<DashboardAnalytics>(`/api/analytics/dashboard?${params}`);
  },
  getPackAnalytics: (packId: string, period: AnalyticsPeriod = '7d', repo?: string) => {
    const params = new URLSearchParams({ period });
    if (repo) params.set('repo', repo);
    return request<PackAnalytics>(`/api/analytics/pack/${packId}?${params}`);
  },
  getHeartbeat: (limit = 50, repo?: string) => {
    const params = new URLSearchParams({ limit: String(limit) });
    if (repo) params.set('repo', repo);
    return request<HeartbeatResponse>(`/api/analytics/heartbeat?${params}`);
  },

  // PR Health Pack — async fire-and-poll
  startPrSwitch: (newRepo: string) =>
    request<SwitchStatusResponse>('/api/pr-health/switch-repo', {
      method: 'POST',
      body: JSON.stringify({ newRepo }),
    }),
  getPrSwitchStatus: () =>
    request<SwitchStatusResponse>('/api/pr-health/switch-status'),
  getPrSwitchCooldown: () =>
    request<{ active: boolean; remainingMs: number }>('/api/pr-health/switch-cooldown'),
  startPrScan: (repo: string) =>
    request<PrScanStatusResponse>('/api/pr-health/scan', {
      method: 'POST',
      body: JSON.stringify({ repo }),
    }),
  getPrScanStatus: () =>
    request<PrScanStatusResponse>('/api/pr-health/scan-status'),
  getPrLastCheck: (repo: string) =>
    request<{ lastCheckedAt: string | null }>(`/api/pr-health/last-check?repo=${encodeURIComponent(repo)}`),
  activatePrHealthPack: (repo: string) =>
    request<unknown>('/api/pr-health/activate', { method: 'POST', body: JSON.stringify({ repo }) }),
  deactivatePrHealthPack: () =>
    request<{ deleted: number; deactivation?: { total: number; succeeded: number; failed: number; abortedByDeadline: number } }>('/api/pr-health/deactivate', { method: 'POST' }),
  getPrHealthStatus: () =>
    request<unknown>('/api/pr-health/status'),
  getPrHealthScore: (repo: string) =>
    request<unknown>(`/api/pr-health/score?repo=${encodeURIComponent(repo)}`),
  getPrHealthFindings: (repo: string, opts?: { limit?: number; offset?: number }) => {
    const params = new URLSearchParams({ repo });
    if (opts?.limit != null) params.set('limit', String(opts.limit));
    if (opts?.offset != null) params.set('offset', String(opts.offset));
    return request<{ data: Finding[]; total: number }>(`/api/pr-health/findings?${params}`);
  },
  getPrHealthFindingsCount: (repo: string) =>
    request<{ count: number }>(`/api/pr-health/findings/count?repo=${encodeURIComponent(repo)}`),
  snoozeFinding: (id: string, days: number) =>
    request<{ success: boolean }>(`/api/pr-health/findings/${id}/snooze`, { method: 'POST', body: JSON.stringify({ days }) }),
  dismissFinding: (id: string) =>
    request<{ success: boolean }>(`/api/pr-health/findings/${id}/dismiss`, { method: 'POST' }),
  wakeFinding: (id: string) =>
    request<{ success: boolean }>(`/api/pr-health/findings/${id}/wake`, { method: 'POST' }),
  getSnoozedFindings: (opts?: { limit?: number; offset?: number }) => {
    const params = new URLSearchParams();
    if (opts?.limit != null) params.set('limit', String(opts.limit));
    if (opts?.offset != null) params.set('offset', String(opts.offset));
    const qs = params.toString();
    return request<{ data: Finding[]; total: number }>(`/api/pr-health/findings/snoozed${qs ? `?${qs}` : ''}`);
  },
  updateRuleThreshold: (ruleId: string, value: number) =>
    request<{ id: string; threshold: number }>(`/api/pr-health/rules/${ruleId}/threshold`, { method: 'PUT', body: JSON.stringify({ value }) }),
  forceCancelScan: () =>
    request<{ cancelled: boolean; wasRunning: boolean }>('/api/pr-health/force-cancel-scan', { method: 'POST' }),
  forceCancelSwitch: () =>
    request<{ cancelled: boolean; wasRunning: boolean; rollbackAdvice?: string }>('/api/pr-health/force-cancel-switch', { method: 'POST' }),

  // Generic Packs
  listPacks: () => request<unknown[]>('/api/packs'),
  getPackStatus: (packId: string) =>
    request<{ packId: string; activated: boolean; ruleCount: number; missingOptionalRules: string[] }>(
      `/api/packs/${packId}/status`,
    ),
  getPackRules: (packId: string) => request<unknown[]>(`/api/packs/${packId}/rules`),
  activatePack: (packId: string, config: Record<string, unknown>) =>
    request<{
      rules: Array<{ id: string; name: string }>;
      activation: { total: number; registered: number; failed: number; retrying: number };
    }>(`/api/packs/${packId}/activate`, {
      method: 'POST',
      body: JSON.stringify(config),
    }),
  deactivatePack: (packId: string) =>
    request<{ deleted: number; deactivation?: { total: number; succeeded: number; failed: number; abortedByDeadline: number } }>(`/api/packs/${packId}/deactivate`, { method: 'POST' }),
  getDashboardSummary: (repo?: string) => {
    const params = repo ? `?repo=${encodeURIComponent(repo)}` : '';
    return request<DashboardSummary>(`/api/analytics/dashboard-summary${params}`);
  },
  getPackNotificationPreferences: (packId: string) =>
    request<Record<string, unknown>>(`/api/packs/${packId}/notification-preferences`),
  updatePackNotificationPreferences: (packId: string, prefs: Record<string, unknown>) =>
    request<Record<string, unknown>>(`/api/packs/${packId}/notification-preferences`, { method: 'PUT', body: JSON.stringify(prefs) }),

  // Deploy Safety
  getDeploySafetyConfig: () =>
    request<Record<string, unknown>>('/api/deploy-safety/config'),
  updateDeploySafetyConfig: (config: Record<string, unknown>) =>
    request<{ success: boolean; config: Record<string, unknown> }>('/api/deploy-safety/config', { method: 'PUT', body: JSON.stringify(config) }),
  testHealthEndpoint: (url: string) =>
    request<{ healthy: boolean; statusCode: number | null; responseTimeMs: number; error?: string; bodyPreview?: string }>(
      '/api/deploy-safety/test-health',
      { method: 'POST', body: JSON.stringify({ url }) },
    ),
  getCiStatus: (repo?: string) =>
    request<{ ciStatus: string; lastRunAt: string | null; workflowName: string | null; errorType?: 'fetch_failed' | 'no_data'; error?: string }>(
      `/api/deploy-safety/ci-status${repo ? `?repo=${encodeURIComponent(repo)}` : ''}`,
    ),
  getDeployStatus: () =>
    request<{ latestDeploy: { uid: string; url: string; state: string; createdAt: string; commitSha: string | null; commitMessage: string; commitAuthor: string } | null; vercelConnected: boolean; errorType?: 'fetch_failed'; error?: string }>(
      '/api/deploy-safety/deploy-status',
    ),
  triggerRollback: (project: string) =>
    request<{ success: boolean; data?: { deploymentId: string; url: string; note: string }; error?: string }>(
      '/api/deploy-safety/rollback',
      { method: 'POST', body: JSON.stringify({ project }) },
    ),

  // Schedules
  getBusinessHours: () =>
    request<{ schedule: BusinessHoursSchedule | null; isEnabled: boolean }>('/api/schedules/business-hours'),
  upsertBusinessHours: (schedule: BusinessHoursSchedule) =>
    request<unknown>('/api/schedules/business-hours', { method: 'PUT', body: JSON.stringify({ schedule }) }),
  getBusinessHoursStatus: () =>
    request<{ isBusinessHours: boolean }>('/api/schedules/business-hours/status'),
  simulateBusinessHours: (time: string, day: number) =>
    request<{ isBusinessHours: boolean; reason: string; schedule: { start: string; end: string; overnight: boolean } | null; timezone: string }>(
      '/api/schedules/business-hours/simulate',
      { method: 'POST', body: JSON.stringify({ time, day }) },
    ),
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
  endFreezeWindowEarly: (id: string, reason?: string) =>
    request<FreezeWindow>(`/api/schedules/freeze-windows/${id}/end`, {
      method: 'POST',
      body: JSON.stringify(reason ? { reason } : {}),
    }),
  quickFreeze: (durationMinutes: number, reason?: string) =>
    request<FreezeWindow>('/api/schedules/freeze-windows/quick', { method: 'POST', body: JSON.stringify({ durationMinutes, reason }) }),
  getFreezeStatus: () =>
    request<{ frozen: boolean; activeWindow: { id: string; name: string; endsAt: string } | null; totalActiveWindows: number; maxWindows: number }>('/api/schedules/freeze-windows/status'),

  // Policies
  getPolicies: (opts?: { page?: number; pageSize?: number; filter?: string; search?: string; repo?: string }) => {
    const params = new URLSearchParams();
    if (opts?.page) params.set('page', String(opts.page));
    if (opts?.pageSize) params.set('pageSize', String(opts.pageSize));
    if (opts?.filter && opts.filter !== 'all') params.set('filter', opts.filter);
    if (opts?.search) params.set('search', opts.search);
    if (opts?.repo) params.set('repo', opts.repo);
    const qs = params.toString();
    return request<PaginatedResponse<Policy> & { warnings?: ValidationWarning[] }>(`/api/policies${qs ? `?${qs}` : ''}`);
  },
  getPolicySummary: () =>
    request<PolicySummary>('/api/policies/summary'),
  getPolicy: (id: string) => request<Policy & { readyToPromote: boolean }>(`/api/policies/${id}`),
  createPolicy: (input: Record<string, unknown>) =>
    request<Policy>('/api/policies', { method: 'POST', body: JSON.stringify(input) }),
  updatePolicy: (id: string, input: Record<string, unknown>) =>
    request<Policy>(`/api/policies/${id}`, { method: 'PUT', body: JSON.stringify(input) }),
  deletePolicy: (id: string) => request<void>(`/api/policies/${id}`, { method: 'DELETE' }),
  activatePolicy: (id: string) => request<Policy>(`/api/policies/${id}/activate`, { method: 'POST' }),
  deactivatePolicy: (id: string) => request<Policy>(`/api/policies/${id}/deactivate`, { method: 'POST' }),
  promotePolicy: (id: string) => request<Policy>(`/api/policies/${id}/promote`, { method: 'POST' }),
  resetCircuitBreaker: (id: string) =>
    request<{ reset: boolean }>(`/api/policies/${id}/reset-circuit-breaker`, { method: 'POST' }),
  getPolicyAttentionCount: () =>
    request<{ count: number }>('/api/policies/attention-count'),
  getPolicyErrorTrend: () =>
    request<number[]>('/api/policies/error-trend'),
  getPolicyHealthStatus: () =>
    request<{ reliabilityRate: number | null; recentErrorCount: number }>('/api/policies/health-status'),
  validatePolicyConditions: (conditions: { logic: string; conditions: Array<{ provider: string; check: string }> }) =>
    request<{ warnings: string[] }>('/api/policies/validate-conditions', {
      method: 'POST',
      body: JSON.stringify({ conditions }),
    }),
  getPolicyEvaluations: (id: string, page = 1, pageSize = 20) =>
    request<PolicyEvaluation[]>(`/api/policies/${id}/evaluations?page=${page}&pageSize=${pageSize}`),
  getPolicyTemplates: () => request<PolicyTemplate[]>('/api/policies/templates'),
  testEvaluatePolicy: (id: string, limit = 10, state: 'open' | 'merged' = 'open') =>
    request<DryRunResult>(`/api/policies/${id}/test-evaluate`, {
      method: 'POST',
      body: JSON.stringify({ limit, state }),
    }),
  duplicatePolicy: (id: string, name?: string) =>
    request<Policy>(`/api/policies/${id}/duplicate`, {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  bulkPolicyAction: (policyIds: string[], action: BulkAction) =>
    request<BulkActionResult>('/api/policies/bulk-action', {
      method: 'POST',
      body: JSON.stringify({ policyIds, action }),
    }),
  pauseAllPolicies: () => request<{ paused: boolean }>('/api/policies/pause-all', { method: 'POST' }),
  resumeAllPolicies: () => request<{ resumed: boolean }>('/api/policies/resume-all', { method: 'POST' }),

  // Policy Overrides
  requestOverride: (policyId: string, input: {
    evaluationId: string; repo: string; prNumber: number; sha: string; reason: string;
  }) =>
    request<unknown>(`/api/policies/${policyId}/override`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  getOverridesByPolicy: (policyId: string) =>
    request<unknown[]>(`/api/policies/${policyId}/overrides`),
  approveOverride: (id: string, reason?: string) =>
    request<unknown>(`/api/overrides/${id}/approve`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  denyOverride: (id: string, reason?: string) =>
    request<unknown>(`/api/overrides/${id}/deny`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  // Team
  getTeamMembers: (opts?: { page?: number; pageSize?: number; search?: string; role?: string }) => {
    const qs = new URLSearchParams();
    if (opts?.page) qs.set('page', String(opts.page));
    if (opts?.pageSize) qs.set('pageSize', String(opts.pageSize));
    if (opts?.search) qs.set('search', opts.search);
    if (opts?.role) qs.set('role', opts.role);
    const query = qs.toString();
    return request<{ data: TeamMember[]; total: number; page: number; pageSize: number }>(`/api/team/members${query ? `?${query}` : ''}`);
  },
  getTeamStats: () => request<{ role: string; count: number }[]>('/api/team/members/stats'),
  getTeamActivity: (params?: { since?: string; pageSize?: number; filter?: string }) => {
    const qs = new URLSearchParams();
    if (params?.since) qs.set('since', params.since);
    if (params?.pageSize) qs.set('pageSize', String(params.pageSize));
    if (params?.filter) qs.set('filter', params.filter);
    return request<{ data: AuditEvent[]; hasMore: boolean; nextCursor: string | null }>(
      `/api/team/activity?${qs}`,
    );
  },
  sendInvitation: (email: string, role: string) =>
    request<{ status: string; email: string; role: string }>('/api/team/invitations', {
      method: 'POST',
      body: JSON.stringify({ email, role }),
    }),
  getInvitations: () => request<unknown[]>('/api/team/invitations'),
  resendInvitation: (id: string) =>
    request<{ success: boolean }>(`/api/team/invitations/${id}/resend`, { method: 'POST' }),
  revokeInvitation: (id: string) =>
    request<{ success: boolean }>(`/api/team/invitations/${id}`, { method: 'DELETE' }),
  getInvitationPreview: (token: string) =>
    request<{
      orgName: string;
      plan: string;
      role: string;
      inviterEmail: string;
      memberCount: number;
      status: string;
      expired: boolean;
      alreadyMember: boolean;
    }>(`/api/team/invitations/preview?token=${encodeURIComponent(token)}`),
  acceptInvitation: (token: string) =>
    request<{ success: boolean; orgId: string; role: string }>('/api/team/invitations/accept', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),
  changeMemberRole: (memberId: string, role: string) =>
    request<unknown>(`/api/team/members/${memberId}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    }),
  removeMember: (memberId: string) =>
    request<{ success: boolean }>(`/api/team/members/${memberId}`, { method: 'DELETE' }),
  transferOwnership: (newOwnerId: string) =>
    request<{ success: boolean; transferId: string }>('/api/team/transfer-ownership', {
      method: 'POST',
      body: JSON.stringify({ newOwnerId }),
    }),
  listAdmins: () =>
    request<{
      admins: Array<{
        userId: string;
        name: string;
        email: string;
        avatarUrl: string | null;
        memberSince: string | null;
      }>;
    }>('/api/team/admins'),
  getUndoInfo: (token: string) =>
    request<{
      orgName: string;
      fromUserName: string;
      toUserName: string;
      createdAt: string;
      expiresAt: string;
      status: string;
    }>('/api/team/transfer-undo-info', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),
  undoTransfer: (token: string) =>
    request<{ success: boolean; orgName: string; blockedAttempts: number }>('/api/team/transfer-undo', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),
  requestExport: (includes: string[]) =>
    request<{ exportId: string; status: string }>('/api/export/request', {
      method: 'POST',
      body: JSON.stringify({ includes }),
    }),
  getExportStatus: (exportId: string) =>
    request<{
      status: string;
      progress: number;
      currentStep: string | null;
      fileName: string | null;
      fileSize: number | null;
      expiresAt: string | null;
      error: string | null;
    }>(`/api/export/status/${exportId}`),
  getExportDownloadUrl: (exportId: string) =>
    request<{ url: string; fileName: string; expiresAt: string }>(`/api/export/download/${exportId}`),
  getExportHistory: () =>
    request<{
      exports: Array<{
        id: string;
        status: string;
        includes: string[];
        fileSize: number | null;
        fileName: string | null;
        expiresAt: string | null;
        createdAt: string;
        completedAt: string | null;
      }>;
    }>('/api/export/history'),
  getExportPreview: () =>
    request<{
      items: Array<{ key: string; label: string; count: number; estimatedSize: number }>;
    }>('/api/export/preview'),
  getExportRateLimit: () =>
    request<{ limited: boolean; nextAvailableAt: string | null }>('/api/export/rate-limit'),
  cancelExport: (exportId: string) =>
    request<{ success: boolean }>(`/api/export/cancel/${exportId}`, { method: 'POST' }),
  getApprovalSettings: () =>
    request<Record<string, unknown> | null>('/api/team/approval-settings'),
  updateApprovalSettings: (settings: Record<string, unknown>) =>
    request<Record<string, unknown>>('/api/team/approval-settings', {
      method: 'POST',
      body: JSON.stringify(settings),
    }),

  // Audit Log
  getAuditLog: (filters?: {
    page?: number; pageSize?: number; action?: string; actorId?: string;
    resourceType?: string; from?: string; to?: string; search?: string;
  }) => {
    const qs = new URLSearchParams();
    if (filters?.page) qs.set('page', String(filters.page));
    if (filters?.pageSize) qs.set('pageSize', String(filters.pageSize));
    if (filters?.action) qs.set('action', filters.action);
    if (filters?.actorId) qs.set('actorId', filters.actorId);
    if (filters?.resourceType) qs.set('resourceType', filters.resourceType);
    if (filters?.from) qs.set('from', filters.from);
    if (filters?.to) qs.set('to', filters.to);
    if (filters?.search) qs.set('search', filters.search);
    return request<{ data: AuditEvent[]; total: number; page: number; pageSize: number }>(`/api/audit-log?${qs}`);
  },
  getAuditHealth: () =>
    request<{
      status: 'healthy' | 'degraded';
      totalEvents: number;
      failedCount: number;
      coverage: number;
      period: string;
    }>('/api/audit-log/health'),

  getFailedAuditEvents: () =>
    request<Array<{
      id: string;
      orgId: string;
      payload: Record<string, unknown>;
      errorMessage: string;
      errorStack: string | null;
      createdAt: string;
    }>>('/api/audit-log/failed-events'),

  exportAuditLog: (filters?: { action?: string; actorId?: string; resourceType?: string; from?: string; to?: string }) => {
    const qs = new URLSearchParams();
    if (filters?.action) qs.set('action', filters.action);
    if (filters?.actorId) qs.set('actorId', filters.actorId);
    if (filters?.resourceType) qs.set('resourceType', filters.resourceType);
    if (filters?.from) qs.set('from', filters.from);
    if (filters?.to) qs.set('to', filters.to);
    return request<{ csv: string }>(`/api/audit-log/export?${qs}`);
  },

  // Approvals
  getApprovals: (status?: string, opts?: { page?: number; pageSize?: number }) => {
    const qs = new URLSearchParams();
    if (status) qs.set('status', status);
    if (opts?.page) qs.set('page', String(opts.page));
    if (opts?.pageSize) qs.set('pageSize', String(opts.pageSize));
    return request<{ data: import('@tinyops/shared').ApprovalSummary[]; page: number; pageSize: number; total?: number; totalPages?: number }>(`/api/approvals?${qs}`);
  },
  getApproval: (id: string) =>
    request<import('@tinyops/shared').ApprovalSummary>(`/api/approvals/${id}`),
  requestApproval: (ruleId: string, actionType: string, notes?: string) =>
    request<unknown>('/api/approvals', {
      method: 'POST',
      body: JSON.stringify({ ruleId, actionType, notes }),
    }),
  approveRequest: (id: string, comment?: string) =>
    request<import('@tinyops/shared').ApprovalSummary>(`/api/approvals/${id}/approve`, {
      method: 'POST',
      body: JSON.stringify({ comment }),
    }),
  denyRequest: (id: string, comment?: string) =>
    request<unknown>(`/api/approvals/${id}/deny`, {
      method: 'POST',
      body: JSON.stringify({ comment }),
    }),
  getPendingApprovalForRule: (ruleId: string) =>
    request<unknown>(`/api/approvals/for-rule/${ruleId}`),
  getFailedApprovalForRule: (ruleId: string) =>
    request<import('@tinyops/shared').ApprovalSummary | null>(`/api/approvals/for-rule/${ruleId}/failed`),
  retryApprovalExecution: (id: string) =>
    request<import('@tinyops/shared').ApprovalSummary>(`/api/approvals/${id}/retry`, {
      method: 'POST',
    }),
  cancelApproval: (id: string) =>
    request<import('@tinyops/shared').ApprovalSummary>(`/api/approvals/${id}/cancel`, {
      method: 'POST',
    }),
  resendApprovalNotification: (approvalId: string) =>
    request<{ delivered: number; failed: number; failedRecipients?: string[]; sentAt: string; suppressed?: boolean; retryAfter?: string | null }>(`/api/approvals/${approvalId}/resend-notification`, { method: 'POST' }),
  getPendingApprovalCount: () =>
    request<{ count: number }>('/api/approvals/pending-count'),

  getViolation: (evaluationId: string) =>
    request<{
      evaluation: {
        id: string;
        repo: string;
        prNumber: number;
        sha: string;
        passed: boolean;
        enforcementLevel: string;
        conditionResults: Array<{ condition: Record<string, unknown>; passed: boolean; actualValue: unknown; message: string; dataUnavailable?: boolean }>;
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
      batchStats?: {
        total: number;
        evaluated: number;
        errors: number;
      };
    }>(`/api/violations/${evaluationId}`),

  // --- Notifications ---
  getNotifications: (params?: {
    unreadOnly?: boolean;
    category?: string;
    limit?: number;
    offset?: number;
  }) => {
    const query = new URLSearchParams();
    if (params?.unreadOnly) query.set('unreadOnly', 'true');
    if (params?.category) query.set('category', params.category);
    if (params?.limit) query.set('limit', String(params.limit));
    if (params?.offset) query.set('offset', String(params.offset));
    const qs = query.toString();
    return request<{
      items: Array<{
        id: string;
        category: string;
        title: string;
        body: string;
        actionUrl: string | null;
        resourceType: string | null;
        resourceId: string | null;
        severity: string;
        readAt: string | null;
        emailSentAt: string | null;
        reason: string | null;
        createdAt: string;
      }>;
      total: number;
      limit: number;
      offset: number;
    }>(`/api/notifications${qs ? `?${qs}` : ''}`);
  },

  getUnreadNotificationCount: () =>
    request<{ count: number }>('/api/notifications/unread-count'),

  markNotificationsRead: (ids: string[]) =>
    request<{ success: boolean }>('/api/notifications/mark-read', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    }),

  markAllNotificationsRead: () =>
    request<{ success: boolean }>('/api/notifications/mark-all-read', {
      method: 'POST',
    }),

  markCategoryRead: (category: string) =>
    request<{ updated: number }>('/api/notifications/mark-category-read', {
      method: 'POST',
      body: JSON.stringify({ category }),
    }),

  getDigestStatus: () =>
    request<{
      lastSentAt: string | null;
      nextScheduledHour: number;
      hasDigestPreference: boolean;
      pendingItemCount: number;
      orgTimezone: string;
      history: Array<{
        sentAt: string;
        itemCount: number;
      }>;
    }>('/api/notifications/digest-status'),

  sendTestDigest: () =>
    request<{ sent: boolean; itemCount: number }>('/api/notifications/send-test-digest', {
      method: 'POST',
    }),

  getNotificationPreferences: () =>
    request<
      Array<{
        category: string;
        emailEnabled: boolean;
        emailFrequency: string;
        mandatory: boolean;
        updatedAt: string | null;
        updatedVia: string | null;
      }>
    >('/api/notifications/preferences'),

  getNotificationPreferenceHistory: (category: string, limit?: number) =>
    request<
      Array<{
        action: string;
        metadata: Record<string, unknown> | null;
        createdAt: string;
        source: string | null;
      }>
    >(`/api/notifications/preferences/${category}/history${limit ? `?limit=${limit}` : ''}`),

  undoNotificationPreference: (category: string) =>
    request<{ success: boolean; message: string }>(
      `/api/notifications/preferences/${category}/undo`,
      { method: 'POST' },
    ),

  updateNotificationPreference: (
    category: string,
    updates: { emailEnabled?: boolean; emailFrequency?: string },
  ) =>
    request<{ success: boolean }>(
      `/api/notifications/preferences/${category}`,
      { method: 'PATCH', body: JSON.stringify(updates) },
    ),

  sendTestNotification: (channel?: string) =>
    request<{ success: boolean }>('/api/notifications/test', {
      method: 'POST',
    }),

  sendTestSlackNotification: (slackChannel?: string) =>
    request<{ success: boolean; channel: string }>('/api/notifications/test-slack', {
      method: 'POST',
      body: JSON.stringify({ channel: slackChannel }),
    }),

  getQuietHours: () =>
    request<{
      enabled: boolean;
      start: string;
      end: string;
      timezone: string;
    }>('/api/notifications/quiet-hours'),

  updateQuietHours: (config: {
    enabled: boolean;
    start: string;
    end: string;
    timezone: string;
  }) =>
    request<{ success: boolean }>('/api/notifications/quiet-hours', {
      method: 'PATCH',
      body: JSON.stringify(config),
    }),

  revokeUnsubscribeToken: () =>
    request<{ ok: boolean; message: string }>('/api/notifications/revoke-unsubscribe-token', {
      method: 'POST',
    }),

  getUsageCheckStatus: () =>
    request<{ lastCheckedAt: string | null }>('/api/notifications/usage-check-status'),

  getDeliveryLog: (params?: { limit?: number; offset?: number; triggerType?: string }) => {
    const query = new URLSearchParams();
    if (params?.limit) query.set('limit', String(params.limit));
    if (params?.offset) query.set('offset', String(params.offset));
    if (params?.triggerType) query.set('triggerType', params.triggerType);
    const qs = query.toString();
    return request<Array<{
      id: string;
      orgId: string;
      triggerType: string;
      category: string;
      title: string;
      resourceType: string | null;
      resourceId: string | null;
      status: string;
      errorMessage: string | null;
      recipientCount: number | null;
      createdAt: string;
    }>>(`/api/notifications/delivery-log${qs ? `?${qs}` : ''}`);
  },

  sendTestTrigger: (category: string) =>
    request<{ sent: boolean }>('/api/notifications/test-trigger', {
      method: 'POST',
      body: JSON.stringify({ category }),
    }),

  // Policy Webhook
  getPolicyWebhookStatus: () =>
    request<PolicyWebhookStatus>('/api/policy-webhooks/status'),

  generatePolicyWebhookSecret: () =>
    request<{ secret: string; webhookUrl: string }>('/api/policy-webhooks/generate-secret', { method: 'POST' }),

  rotatePolicyWebhookSecret: (gracePeriodHours = 24) =>
    request<{ newSecret: string; previousSecretExpiresAt: string; gracePeriodHours: number }>(
      '/api/policy-webhooks/rotate-secret',
      { method: 'POST', body: JSON.stringify({ gracePeriodHours }) },
    ),

  getPolicyWebhookDeliveries: (limit = 20, offset = 0, evalStatus?: string) =>
    request<{ data: PolicyWebhookDelivery[]; total: number }>(
      `/api/policy-webhooks/deliveries?limit=${limit}&offset=${offset}${evalStatus ? `&evalStatus=${evalStatus}` : ''}`,
    ),

  getPolicyWebhookDeliveryStats: () =>
    request<PolicyWebhookDeliveryStats>('/api/policy-webhooks/deliveries/stats'),

  getPolicyWebhookLastDelivery: () =>
    request<{ receivedAt: string | null }>('/api/policy-webhooks/deliveries/last'),

  getPolicyWebhookRateLimitStatus: () =>
    request<{ mode: string; current: number; limit: number; resetsInMs: number }>(
      '/api/policy-webhooks/rate-limit-status',
    ),

  getPolicyWebhookHealthHistory: () =>
    request<{ timestamp: string; successRate: number }[]>(
      '/api/policy-webhooks/health-history',
    ),

  sendPolicyWebhookTestPing: () =>
    request<{ delivered: boolean }>('/api/policy-webhooks/test-ping', { method: 'POST' }),

  getPolicyWebhookSecret: () =>
    request<{ secret: string }>('/api/policy-webhooks/secret'),

  deletePolicyWebhookSecret: () =>
    request<{ disabled: boolean }>('/api/policy-webhooks/secret', { method: 'DELETE' }),

  reEvaluatePolicies: (repo?: string, prNumber?: number) =>
    request<{ ok: boolean; queued: number }>(
      '/api/policy-webhooks/re-evaluate',
      { method: 'POST', body: JSON.stringify({ repo, prNumber }) },
    ),

  getEnforcementGaps: () =>
    request<{ gaps: import('@tinyops/shared').EnforcementGap[] }>(
      '/api/policy-webhooks/enforcement-gaps',
    ),

  getEnforcementGapTimeline: (params: {
    from: string;
    to: string;
    policyId?: string;
    cause?: string;
    limit?: number;
    offset?: number;
  }) =>
    request<import('@tinyops/shared').GapTimelineResponse>(
      `/api/policies/gaps?${new URLSearchParams(
        Object.entries(params).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)])
      ).toString()}`
    ),

  getPolicyGaps: (policyId: string, params: { from: string; to: string; limit?: number; offset?: number }) =>
    request<import('@tinyops/shared').GapTimelineResponse>(
      `/api/policies/${policyId}/gaps?${new URLSearchParams(
        Object.entries(params).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)])
      ).toString()}`
    ),

  exportEnforcementGaps: (params: { from: string; to: string; policyId?: string; cause?: string }) =>
    request<{ exportId: string; status: string; csv: string; filename: string }>('/api/policies/gaps/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...params, format: 'csv' }),
    }),

  recheckGap: (gapId: string, params: { from: string; to: string }) =>
    request<{ queued: number; total: number; truncated: boolean; prs: Array<{ repo: string; prNumber: number }> }>(
      `/api/policies/gaps/${gapId}/recheck`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params) }
    ),

  hasEnforcementGaps: () =>
    request<{ hasGaps: boolean; activeGaps: number }>('/api/policies/has-gaps'),

  getPolicyAlertConfig: () =>
    request<{ failureThreshold: number; commitStatusOnFailure: boolean; escalationThreshold: number }>(
      '/api/policy-webhooks/alert-config',
    ),

  updatePolicyAlertConfig: (config: { failureThreshold?: number; commitStatusOnFailure?: boolean; escalationThreshold?: number }) =>
    request<{ ok: boolean }>(
      '/api/policy-webhooks/alert-config',
      { method: 'PUT', body: JSON.stringify(config) },
    ),

  getSystemHealth: () =>
    request<import('@tinyops/shared').SystemHealthResponse>('/api/system/health'),

  getWebhookHealthStats: (period: string) =>
    request<import('@tinyops/shared').WebhookHealthStats>(`/api/system/webhook-health-stats?period=${period}`),

  getRateLimitStatus: (ruleId: string) =>
    request<import('@tinyops/shared').RateLimitStatusResponse>(`/api/rules/${ruleId}/rate-limit/status`),
  updateRuleRateLimit: (ruleId: string, limit: number | null) =>
    request<{ ok: boolean }>(`/api/rules/${ruleId}/rate-limit`, { method: 'PUT', body: JSON.stringify({ webhookRateLimit: limit }) }),

  getOpsHealth: () =>
    request<import('@tinyops/shared').OpsHealthWithWorkerResponse>('/api/system/health/ops'),

  getEnforcementHealth: () =>
    request<import('@tinyops/shared').EnforcementHealthResponse>('/api/policies/enforcement-health'),

  getBillingHealth: () =>
    request<import('@tinyops/shared').BillingHealthResponse>('/api/billing/health'),

  getSystemHealthDetail: () =>
    request<import('@tinyops/shared').SystemHealthDetailResponse>('/api/system/health/detail'),

  getCriticalAlerts: () =>
    request<{ alerts: import('@tinyops/shared').CriticalAlert[] }>('/api/system/critical-alerts'),

  getStaleChecks: () =>
    request<Array<{ id: string; repo: string | null; prNumber: number | null; pendingSince: string }>>('/api/policies/stale-checks'),

  retryEvaluation: (id: string) =>
    request<{ queued: boolean }>(`/api/policies/${id}/retry-evaluation`, { method: 'POST' }),

  retryPolicyEvaluation: (policyId: string, evalId: string) =>
    request<{
      success: boolean;
      passed: boolean | null;
      conditionResults: unknown[];
      previouslyBlocked: boolean;
      nowPassed: boolean;
      autoRecovered: boolean;
      otherPoliciesStillBlocking: number;
      otherBlockingPolicies: string[];
    }>(`/api/policies/${policyId}/evaluations/${evalId}/retry`, { method: 'POST' }),

  getUnhardenedPolicyCount: () =>
    request<{ count: number; recentOutageCount: number }>('/api/policies/unhardened-count'),

  hardenAllPolicies: () =>
    request<{ updated: number; message: string }>('/api/policies/bulk/harden', { method: 'POST' }),

  retryScheduler: (ruleId: string) =>
    request<Record<string, unknown>>(`/api/rules/${ruleId}/retry-scheduler`, { method: 'POST' }),

  getOperationsHealthSummary: () =>
    request<import('@tinyops/shared').OperationsHealthSummary>('/api/operations-health/summary'),

  getOperationsHealthDetail: () =>
    request<import('@tinyops/shared').OperationsHealthDetail>('/api/operations-health/detail'),

  retryFailedOperation: (id: string) =>
    request<{ success: boolean; reason?: string }>(`/api/operations-health/${id}/retry`, { method: 'POST' }),

  dismissFailedOperation: (id: string) =>
    request<Record<string, unknown>>(`/api/operations-health/${id}/dismiss`, { method: 'POST' }),

  getIntegrationHealthTimeline: (provider: string, days?: number) =>
    request<{ segments: Array<'healthy' | 'degraded' | 'unknown'>; uptimePercent: number; lastIncidentAt: string | null; lastRecoveryAt: string | null }>(
      `/api/integrations/${provider}/health-timeline${days ? `?days=${days}` : ''}`,
    ),

  retryPrHealthRecovery: () =>
    request<{ status: 'success' | 'failed' | 'checking'; nextRetryAt?: string }>('/api/pr-health/retry-recovery', { method: 'POST' }),

  getCombinedHealth: () =>
    request<{
      overall: string;
      services: Array<{ name: string; status: string; metric?: string }>;
      recentEvents: Array<{ type: string; message: string; timestamp: string }>;
      processorHealth: Record<string, { lastBeat: number | null; stale: boolean; label: string }>;
      suppression?: { status: 'healthy' | 'degraded'; cacheStats: { size: number; fillRatio: number } };
      reliability?: { score: number | null; successCount: number; totalCount: number; periodDays: number };
      schedulerConnected?: boolean;
      reconciliation?: { status: string; processedCount: number; totalOrgs: number; mismatchCount?: number; failedCount?: number; elapsedMs?: number; completedAt?: string } | null;
      startedAt?: string;
    }>('/api/system/health/combined'),

  getSuppressionHealth: () =>
    request<{ status: 'healthy' | 'degraded'; cacheStats: { size: number; fillRatio: number } }>('/api/notifications/suppression-health'),

  getDeliveryStats: () =>
    request<{ attemptedCount: number; sentCount: number; sendRate: number | null; period: string }>('/api/notifications/delivery-stats'),

  getProcessorHealth: () =>
    request<{ processors: Record<string, { status: 'healthy' | 'stale'; lastBeatAt: string | null }>; deliveryLogFailures: number }>('/api/notifications/processor-health'),

  getDeliveryHealthHistory: () =>
    request<{ provider: string; fromHealthy: boolean; toHealthy: boolean; createdAt: string; trigger: string }[]>('/api/notifications/delivery-health-history'),

  getNotificationAuditTrail: () =>
    request<{ entries: { id: string; category: string; title: string; status: string; createdAt: string; recipientCount: number | null }[] }>('/api/notifications/audit-trail'),

  refreshOrgPlan: () =>
    request<{ plan: string }>('/api/billing/refresh-plan', { method: 'POST' }),

  getInfrastructureHealth: () =>
    request<import('@tinyops/shared').InfraHealthDetail>('/api/system/health/infrastructure'),

  // API Keys
  getApiKeys: () =>
    request<Array<{
      id: string;
      name: string;
      description: string | null;
      prefix: string;
      scope: string;
      expiresAt: string | null;
      lastUsedAt: string | null;
      revokedAt: string | null;
      rateLimit: number | null;
      createdAt: string;
    }>>('/api/api-keys'),

  createApiKey: (input: { name: string; description?: string; scope: string; expiresInDays?: number | null; rateLimit?: number | null }) =>
    request<{
      id: string;
      name: string;
      prefix: string;
      scope: string;
      key: string;
      expiresAt: string | null;
      createdAt: string;
    }>('/api/api-keys', { method: 'POST', body: JSON.stringify(input) }),

  revokeApiKey: (id: string) =>
    request<{ id: string; revokedAt: string }>(`/api/api-keys/${id}`, { method: 'DELETE' }),

  rotateApiKey: (id: string) =>
    request<{ newKey: string; prefix: string }>(`/api/api-keys/${id}/rotate`, { method: 'POST' }),

  // Suggestions
  getSuggestions: (filters?: { page?: number; pageSize?: number; source?: string; category?: string; sort?: string }) => {
    const params = new URLSearchParams();
    if (filters?.page) params.set('page', String(filters.page));
    if (filters?.pageSize) params.set('pageSize', String(filters.pageSize));
    if (filters?.source) params.set('source', filters.source);
    if (filters?.category) params.set('category', filters.category);
    if (filters?.sort) params.set('sort', filters.sort);
    return request<import('@tinyops/shared').SuggestionListResponse>(`/api/suggestions?${params}`);
  },
  getSuggestionCount: () =>
    request<{ count: number }>('/api/suggestions/count'),
  dismissSuggestion: (id: string, reason?: string) =>
    request<{ success: boolean }>(`/api/suggestions/${id}/dismiss`, {
      method: 'POST',
      body: JSON.stringify(reason ? { reason } : {}),
    }),
  snoozeSuggestion: (id: string, days: 7 | 14 | 30) =>
    request<{ success: boolean }>(`/api/suggestions/${id}/snooze`, {
      method: 'POST',
      body: JSON.stringify({ days }),
    }),
  acceptSuggestion: (id: string, body?: { name?: string }) =>
    request<SuggestionAcceptResponse>(`/api/suggestions/${id}/accept`, {
      method: 'POST',
      ...(body && { body: JSON.stringify(body) }),
    }),
  restoreSuggestion: (id: string) =>
    request<{ success: boolean }>(`/api/suggestions/${id}/restore`, { method: 'POST' }),
  getSuggestionsBudget: () =>
    request<{ used: number; limit: number; remaining: number; resetAt: string } | Record<string, never>>('/api/suggestions/budget'),
  getDismissedSuggestions: (page = 1, pageSize = 20) =>
    request<import('@tinyops/shared').SuggestionListResponse>(`/api/suggestions/dismissed?page=${page}&pageSize=${pageSize}`),
  scanSuggestions: () =>
    request<{ count: number }>('/api/suggestions/scan', { method: 'POST' }),
};
