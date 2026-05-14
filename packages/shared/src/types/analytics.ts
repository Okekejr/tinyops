import type { PackCategory } from '../constants/packs';

export type AnalyticsPeriod = '24h' | '7d' | '30d';

export interface DashboardAnalytics {
  period: AnalyticsPeriod;
  overview: ExecutionOverview;
  trend: TrendPoint[];
  usage: UsageSummary;
  degraded?: boolean;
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

export interface ZoneTrend {
  trendData: number[];
  currentMetric: number | null;
  previousMetric: number | null;
  checksToday: number;
  issuesCaught: number;
}

export type ScoreFactorId = 'activeRules' | 'repoCoverage' | 'enforcementStrength' | 'passRate' | 'policyDiversity' | 'infrastructureHealth';

export interface ScoreFactor {
  id: ScoreFactorId;
  label: string;
  description: string;
  earned: number;
  max: number;
  detail: string;
}

export interface ScoreImprovement {
  id: string;
  points: number;
  title: string;
  description: string;
  actionHref: string;
  category: 'policy' | 'coverage' | 'enforcement' | 'diversity';
  dismissible: boolean;
}

export type ScoreLabel = 'Getting Started' | 'Building Coverage' | 'Well Protected' | 'Locked Down';

export interface ScoreMeta {
  totalEvaluations: number;
  isWarmingUp: boolean;
  scoreLabel: ScoreLabel;
}

export interface DashboardSummary {
  protectionScore: number;
  scoreFactors: ScoreFactor[];
  improvements: ScoreImprovement[];
  scoreMeta: ScoreMeta;
  zones: {
    category: PackCategory;
    label: string;
    packId: string;
    activated: boolean;
    ruleCount: number;
    healthStatus: 'healthy' | 'attention' | 'critical' | 'inactive';
    lastActivity: string | null;
    recentEvent: string | null;
    trend?: ZoneTrend;
  }[];
  activePacks: number;
  totalPacks: number;
  suggestedPacks: {
    packId: string;
    reason: string;
  }[];
  evalFailureCount: number;
  evalHealth: number;
  evalTotal: number;
  degraded?: boolean;
}

export interface PackAnalytics {
  packId: string;
  period: '24h' | '7d' | '30d';
  trend: TrendPoint[];
  totalExecutions: number;
  previousTotalExecutions: number;
  successRate: number;
  previousSuccessRate: number;
  lastCheckedAt: string | null;
  recentEvents: PackEvent[];
}

export interface PackEvent {
  id: string;
  ruleId: string;
  ruleName: string;
  status: 'success' | 'failure' | 'skipped' | 'timeout';
  detail: string;
  triggeredAt: string;
  durationMs: number;
}

export interface DeploySafetyStatus {
  status: 'safe' | 'caution' | 'warning';
  reasons: string[];
  timezone: string;
  businessHoursActive: boolean;
  freezeActive: boolean;
  recentFailureCount: number;
  lastDeployAt: string | null;
  lastDeployStatus: string | null;
  degraded?: boolean;
}

export interface HeartbeatResponse {
  events: {
    timestamp: string;
    type: 'success' | 'warning' | 'failure' | 'eval_failure';
    packId: string;
  }[];
}
