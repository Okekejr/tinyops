export type ComponentHealth = 'healthy' | 'degraded' | 'unavailable';
export type RateLimitMode = 'redis' | 'memory-fallback';

export interface SystemHealthResponse {
  redis: ComponentHealth;
  queue: ComponentHealth;
  rateLimiter: RateLimitMode;
  timestamp: string;
}

export interface RateLimitStatusResponse {
  ruleId: string;
  mode: RateLimitMode;
  limit: number;
  current: number | null;
  remaining: number | null;
  resetsAt: string | null;
}

export type OpsHealthStatus = 'healthy' | 'degraded' | 'failing';

export interface OpsHealthIndicator {
  status: OpsHealthStatus;
  metric: string;
  attentionCount: number;
}

export interface OpsHealthResponse {
  scheduler: OpsHealthIndicator;
  executions: OpsHealthIndicator;
  policies: OpsHealthIndicator;
  approvals: OpsHealthIndicator;
}
