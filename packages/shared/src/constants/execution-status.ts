import type { ExecutionStatus, ExecutionMode } from '../types/execution';

export const EXECUTION_STATUS = {
  RUNNING: 'running',
  SUCCESS: 'success',
  FAILURE: 'failure',
  SKIPPED: 'skipped',
  TIMEOUT: 'timeout',
} as const satisfies Record<string, ExecutionStatus>;

export const EXECUTION_MODES = {
  LIVE: 'live',
  SHADOW: 'shadow',
} as const satisfies Record<string, ExecutionMode>;
