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
