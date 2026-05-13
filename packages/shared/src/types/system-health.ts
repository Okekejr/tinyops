export type ComponentHealth = 'healthy' | 'degraded' | 'unavailable';
export type RateLimitMode = 'redis' | 'memory-fallback';

export interface PoolHealth {
  maxPerPool: number;
  totalMax: number;
  peakConcurrentQueries: number;
}

export interface SystemHealthResponse {
  redis: ComponentHealth;
  queue: ComponentHealth;
  database?: ComponentHealth;
  pool?: PoolHealth;
  rateLimiter: RateLimitMode;
  policyRateLimiter: RateLimitMode;
  policyRateLimiterFlapping: boolean;
  dedup?: {
    mode: RateLimitMode;
  };
  redisDataIntegrity?: {
    status: 'healthy' | 'degraded';
    corruptedKeys: string[];
  };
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
  sessions: OpsHealthIndicator;
}

export interface WorkerLiveness {
  alive: boolean;
  lastBeatAt: string | null;
  staleThresholdMs: number;
}

export interface OpsHealthWithWorkerResponse extends OpsHealthResponse {
  worker: WorkerLiveness;
  schedulerConnected: boolean;
}
