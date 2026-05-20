export type ExecutionStatus = 'running' | 'success' | 'failure' | 'skipped' | 'timeout';

export type ExecutionMode = 'live' | 'shadow';

export interface Execution {
  id: string;
  orgId: string;
  ruleId: string;
  idempotencyKey?: string;
  status: ExecutionStatus;
  mode: ExecutionMode;
  triggerData?: unknown;
  conditionResult?: boolean;
  conditionData?: unknown;
  actionResult?: unknown;
  error?: string;
  durationMs?: number;
  startedAt: string;
  completedAt?: string;
}

export interface ConditionResult {
  passed: boolean;
  actualValue: unknown;
  typeMismatch?: {
    actual: string;
    expected: string;
    operator: string;
    message: string;
  };
  matchedItems?: string[];
}

export interface ExecutionResult {
  status: ExecutionStatus;
  conditionResult?: ConditionResult;
  actionResult?: unknown;
  error?: string;
  durationMs: number;
}

export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface ExecutionFilters {
  ruleId?: string;
  status?: ExecutionStatus;
  startDate?: string;
  endDate?: string;
  page?: number;
  pageSize?: number;
}
