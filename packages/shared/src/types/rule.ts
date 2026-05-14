export type RuleMode = 'disabled' | 'shadow' | 'live';
export type SchedulerStatus = 'registered' | 'pending_registration' | 'registration_failed';
export type RuleStatus = 'success' | 'failure' | 'skipped' | 'timeout';

export interface Rule {
  id: string;
  orgId: string;
  name: string;
  description: string | null;
  yamlSource: string;
  parsedRule: Record<string, unknown>;
  enabled: boolean | null;
  mode: RuleMode;
  triggerType: string;
  triggerConfig: TriggerConfig;
  conditionConfig: ConditionConfig | null;
  actionConfig: ActionConfig;
  scheduleGuard: ScheduleGuard | null;
  webhookSecret: string | null;
  hmacSecret: string | null;
  previousWebhookSecret: string | null;
  previousSecretExpiresAt: string | null;
  packId: string | null;
  lastRunAt: string | null;
  lastStatus: RuleStatus | null;
  schedulerStatus: SchedulerStatus;
  lastScheduledAt: string | null;
  schedulerLastVerifiedAt: string | null;
  runCount: number | null;
  shadowSuccessCount: number | null;
  shadowEvaluationCount: number | null;
  webhookRateLimit: number | null;
  disabledByDowngrade: boolean;
  previousMode: string | null;
  createdBy: string | null;
  updatedBy: string | null;
  source: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export type RuleResponse = Omit<Rule, 'previousWebhookSecret'>;

export interface ParsedRule {
  trigger: TriggerConfig;
  condition?: ConditionConfig;
  action: ActionConfig;
  scheduleGuard?: ScheduleGuard;
}

export interface TriggerConfig {
  type: 'schedule' | 'webhook' | 'poll';
  cron?: string;
  event?: string;
  interval?: string;
  source?: 'github' | 'generic';
}

export interface ConditionConfig {
  provider: string;
  check: string;
  operator: Operator;
  value?: string | number | boolean;
  repo?: string;
  channel?: string;
}

export type Operator =
  | 'gt'
  | 'lt'
  | 'eq'
  | 'gte'
  | 'lte'
  | 'contains'
  | 'not_contains'
  | 'matches'
  | 'none_match'
  | 'any_match'
  | 'is_empty'
  | 'is_not_empty';

export interface ActionConfig {
  provider: string;
  method: string;
  params: Record<string, unknown>;
  repo?: string;
}

export interface ScheduleGuard {
  duringBusinessHours?: boolean;
  excludeFreezeWindows?: boolean;
  daysOfWeek?: number[];
}

export interface ScheduleGuardResult {
  allowed: boolean;
  reason?: string;
}

export interface BusinessHoursSchedule {
  [day: string]: {
    enabled: boolean;
    start: string;
    end: string;
  };
}
