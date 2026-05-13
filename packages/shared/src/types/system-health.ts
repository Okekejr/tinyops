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

export interface RateLimiterDetail {
  name: string;
  mode: RateLimitMode;
  transitionedAt: string | null;
  currentLoad: number;
  limit: number;
  windowMs: number;
}

export interface CacheHealthEntry {
  name: string;
  capacity: number;
  currentSize: number;
  fillRatio: number;
  evictionCount: number;
  ttlMs: number;
  hitRate: number;
}

export interface InfraEvent {
  timestamp: string;
  type: 'transition' | 'eviction' | 'pressure' | 'recovery';
  component: string;
  detail: string;
  severity: 'info' | 'warning' | 'danger';
}

export interface InfraHealthDetail {
  infraConfidence: number;
  infraConfidenceLabel: string;
  rateLimiters: RateLimiterDetail[];
  caches: CacheHealthEntry[];
  events: InfraEvent[];
  instanceCount: number;
  redisConnected: boolean;
  redisLatencyMs: number | null;
}
