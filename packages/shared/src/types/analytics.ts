export interface DashboardAnalytics {
  period: '7d' | '30d';
  overview: ExecutionOverview;
  trend: TrendPoint[];
  usage: UsageSummary;
}

export interface ExecutionOverview {
  totalExecutions: number;
  previousTotal: number;
  successRate: number;
  previousSuccessRate: number;
  avgDurationMs: number;
  previousAvgDurationMs: number;
  estimatedTimeSavedMin: number;
  previousTimeSavedMin: number;
}

export interface TrendPoint {
  date: string;
  total: number;
  success: number;
  failure: number;
}

export interface UsageSummary {
  plan: 'free' | 'pro' | 'team' | 'business';
  rules: { used: number; limit: number };
  executionsToday: { used: number; limit: number };
  integrations: { used: number; limit: number };
}
