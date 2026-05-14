export const FAILED_OPERATION_STATUS = {
  OPEN: 'open',
  RESOLVED: 'resolved',
  DISMISSED: 'dismissed',
} as const;

export type FailedOperationStatus = (typeof FAILED_OPERATION_STATUS)[keyof typeof FAILED_OPERATION_STATUS];
