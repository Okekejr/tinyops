export type RuleMode = 'disabled' | 'shadow' | 'live';

export interface Rule {
  id: string;
  orgId: string;
  name: string;
  description?: string;
  yamlSource: string;
  trigger: TriggerConfig;
  condition?: ConditionConfig;
  action: ActionConfig;
  mode: RuleMode;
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
