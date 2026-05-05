export type RuleMode = 'disabled' | 'shadow' | 'live';
export type SchedulerStatus = 'registered' | 'pending_registration' | 'registration_failed';

export interface Rule {
  id: string;
  orgId: string;
  name: string;
  description?: string;
  yamlSource: string;
  trigger: TriggerConfig;
  condition?: ConditionConfig;
  action: ActionConfig;
  scheduleGuard?: ScheduleGuard;
  mode: RuleMode;
  createdBy?: string | null;
  updatedBy?: string | null;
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
