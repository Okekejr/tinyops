import { load } from 'js-yaml';
import { ruleSchema } from '@tinyops/shared';

export interface RuleFormState {
  name: string;
  description?: string;
  triggerType: string;
  triggerConfig: Record<string, string>;
  condition: {
    provider: string;
    check: string;
    operator: string;
    value: string | number | boolean;
    repo?: string;
    channel?: string;
  };
  skipCondition: boolean;
  action: {
    provider: string;
    method: string;
    params: Record<string, string>;
    repo?: string;
  };
  scheduleGuard: {
    duringBusinessHours: boolean;
    excludeFreezeWindows: boolean;
    daysOfWeek: number[];
  };
}

function yamlSafeValue(val: string | number | boolean): string {
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  const s = String(val);
  if (/[*{}\[\]:,#&!|>'"%@`]/.test(s) || s.trim() !== s || s === '') return `"${s.replace(/"/g, '\\"')}"`;
  return s;
}

const KNOWN_TOP_LEVEL_KEYS = new Set([
  'name',
  'description',
  'trigger',
  'condition',
  'action',
  'schedule_guard',
]);

export function buildYaml(state: RuleFormState): string {
  const safeName = state.name || 'my-rule';
  let yaml = `name: "${safeName}"\n`;

  if (state.description) {
    yaml += `description: "${state.description}"\n`;
  }

  const sg = state.scheduleGuard;
  if (sg && (sg.duringBusinessHours || sg.excludeFreezeWindows || sg.daysOfWeek.length > 0)) {
    yaml += `schedule_guard:\n`;
    if (sg.duringBusinessHours) yaml += `  during_business_hours: true\n`;
    if (sg.excludeFreezeWindows) yaml += `  exclude_freeze_windows: true\n`;
    if (sg.daysOfWeek.length > 0) yaml += `  days_of_week: [${sg.daysOfWeek.join(', ')}]  # 0=Sun, 1=Mon, 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat\n`;
  }

  yaml += `trigger:\n  type: ${state.triggerType}\n`;
  if (state.triggerType === 'schedule' && state.triggerConfig.cron) yaml += `  cron: "${state.triggerConfig.cron}"\n`;
  if (state.triggerType === 'webhook' && state.triggerConfig.event) {
    yaml += `  event: ${state.triggerConfig.event}\n`;
    if (state.triggerConfig.source) yaml += `  source: ${state.triggerConfig.source}\n`;
  }
  if (state.triggerType === 'poll' && state.triggerConfig.interval) yaml += `  interval: "${state.triggerConfig.interval}"\n`;

  if (!state.skipCondition && state.condition.provider && state.condition.check && state.condition.operator) {
    yaml += `condition:\n  provider: ${state.condition.provider}\n  check: ${state.condition.check}\n  operator: ${state.condition.operator}\n`;
    if (state.condition.value !== undefined && state.condition.value !== '') yaml += `  value: ${yamlSafeValue(state.condition.value)}\n`;
    if (state.condition.repo) yaml += `  repo: ${state.condition.repo}\n`;
    if (state.condition.channel) yaml += `  channel: "${state.condition.channel}"\n`;
  }

  if (state.action.provider && state.action.method) {
    yaml += `action:\n  provider: ${state.action.provider}\n  method: ${state.action.method}\n`;
    if (state.action.repo) yaml += `  repo: ${state.action.repo}\n`;
    yaml += `  params:\n`;
    for (const [k, v] of Object.entries(state.action.params)) {
      if (v) yaml += `    ${k}: "${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"\n`;
    }
  }
  return yaml;
}

export function parseYamlToState(yamlStr: string): {
  state: Partial<RuleFormState>;
  unsupportedFields: Record<string, unknown>;
  errors: string[];
} {
  const errors: string[] = [];
  const unsupportedFields: Record<string, unknown> = {};
  const state: Partial<RuleFormState> = {};

  let parsed: Record<string, unknown>;
  try {
    const raw = load(yamlStr);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { state, unsupportedFields, errors: ['YAML must be an object, not an array or scalar'] };
    }
    parsed = raw as Record<string, unknown>;
  } catch (e) {
    return { state, unsupportedFields, errors: [(e as Error).message] };
  }

  if (typeof parsed.name === 'string') state.name = parsed.name;
  if (typeof parsed.description === 'string') state.description = parsed.description;

  const trigger = parsed.trigger as Record<string, unknown> | undefined;
  if (trigger && typeof trigger === 'object') {
    state.triggerType = String(trigger.type ?? 'schedule');
    const config: Record<string, string> = {};
    if (trigger.cron) config.cron = String(trigger.cron);
    if (trigger.event) config.event = String(trigger.event);
    if (trigger.source) config.source = String(trigger.source);
    if (trigger.interval) config.interval = String(trigger.interval);
    state.triggerConfig = config;
  }

  const cond = parsed.condition as Record<string, unknown> | undefined;
  if (cond && typeof cond === 'object') {
    state.skipCondition = false;
    state.condition = {
      provider: String(cond.provider ?? ''),
      check: String(cond.check ?? ''),
      operator: String(cond.operator ?? ''),
      value: cond.value !== undefined ? (cond.value as string | number | boolean) : '',
      repo: cond.repo ? String(cond.repo) : undefined,
      channel: cond.channel ? String(cond.channel) : undefined,
    };
  } else {
    state.skipCondition = true;
    state.condition = { provider: '', check: '', operator: '', value: '' };
  }

  const action = parsed.action as Record<string, unknown> | undefined;
  if (action && typeof action === 'object') {
    const params: Record<string, string> = {};
    if (action.params && typeof action.params === 'object') {
      for (const [k, v] of Object.entries(action.params as Record<string, unknown>)) {
        params[k] = String(v ?? '');
      }
    }
    state.action = {
      provider: String(action.provider ?? ''),
      method: String(action.method ?? ''),
      params,
      repo: action.repo ? String(action.repo) : undefined,
    };
  }

  const sg = parsed.schedule_guard as Record<string, unknown> | undefined;
  if (sg && typeof sg === 'object') {
    state.scheduleGuard = {
      duringBusinessHours: Boolean(sg.during_business_hours),
      excludeFreezeWindows: Boolean(sg.exclude_freeze_windows),
      daysOfWeek: Array.isArray(sg.days_of_week) ? (sg.days_of_week as number[]) : [],
    };
  } else {
    state.scheduleGuard = { duringBusinessHours: false, excludeFreezeWindows: false, daysOfWeek: [] };
  }

  for (const key of Object.keys(parsed)) {
    if (!KNOWN_TOP_LEVEL_KEYS.has(key)) {
      unsupportedFields[key] = parsed[key];
    }
  }

  return { state, unsupportedFields, errors };
}

export function validateYamlSchema(yamlStr: string): {
  valid: boolean;
  errors: { line: number; message: string }[];
} {
  let parsed: unknown;
  try {
    parsed = load(yamlStr);
  } catch (e) {
    const msg = (e as Error).message;
    const lineMatch = msg.match(/line (\d+)/);
    const line = lineMatch ? parseInt(lineMatch[1], 10) : 1;
    return { valid: false, errors: [{ line, message: `Invalid YAML: ${msg}` }] };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { valid: false, errors: [{ line: 1, message: 'YAML must be an object' }] };
  }

  const result = ruleSchema.safeParse(parsed);
  if (result.success) {
    return { valid: true, errors: [] };
  }

  const errors = result.error.issues.map((issue: { path: (string | number)[]; message: string }) => ({
    line: 1,
    message: `${issue.path.join('.')}: ${issue.message}`,
  }));

  return { valid: false, errors };
}

export function mergeUnsupportedFields(yaml: string, unsupportedFields: Record<string, unknown>): string {
  if (Object.keys(unsupportedFields).length === 0) return yaml;
  let merged = yaml;
  for (const [key, value] of Object.entries(unsupportedFields)) {
    if (typeof value === 'object' && value !== null) {
      merged += `${key}:\n`;
      for (const [subKey, subVal] of Object.entries(value as Record<string, unknown>)) {
        merged += `  ${subKey}: ${JSON.stringify(subVal)}\n`;
      }
    } else {
      merged += `${key}: ${JSON.stringify(value)}\n`;
    }
  }
  return merged;
}
