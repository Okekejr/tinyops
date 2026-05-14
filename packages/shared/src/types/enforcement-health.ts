export interface EnforcementConfidence {
  policyId: string;
  policySlug: string;
  confidence: number | null;
  totalAttempts: number;
  successfulEvals: number;
  errors: number;
  timeouts: number;
  circuitBreakerSkips: number;
  lastHealthyEval: string | null;
  segments: EnforcementSegment[];
}

export interface EnforcementSegment {
  evaluatedAt: string;
  status: 'evaluated' | 'error' | 'timeout' | 'circuit_breaker_skip' | 'validation_error';
  passed: boolean;
}

export interface EnforcementHealthResponse {
  overallConfidence: number | null;
  policies: EnforcementConfidence[];
  recentErrors: number;
  hasActiveCircuitBreakers: number;
}

export interface BillingHealthResponse {
  syncStatus: 'synced' | 'stale' | 'drift_detected' | 'unknown';
  lastEventAt: string | null;
  dedupMode: 'redis' | 'memory-fallback';
  lastProcessedAt: number | null;
  fallbackCount: number;
  sparkline: number[];
}

export interface BillingWebhookStatus {
  lastProcessedAt: number | null;
}

export interface SystemHealthDetailResponse {
  overall: 'healthy' | 'degraded' | 'critical';
  services: ServiceHealthEntry[];
  recentEvents: HealthEvent[];
  startedAt?: string;
}

export interface ServiceHealthEntry {
  name: string;
  status: 'healthy' | 'degraded' | 'critical';
  metric?: string;
  detail?: string;
}

export interface HealthEvent {
  timestamp: string;
  type: 'degraded' | 'recovered' | 'error' | 'info';
  service: string;
  title: string;
  description?: string;
  actionUrl?: string;
}

export interface CriticalAlert {
  id: string;
  service: string;
  title: string;
  description: string;
  affectedItems: string[];
  startedAt: string;
  severity: 'critical' | 'warning';
  resolved: boolean;
  resolvedAt: string | null;
}
