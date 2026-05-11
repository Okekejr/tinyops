export const APPROVAL_STATUS = {
  PENDING: 'pending',
  APPROVED: 'approved',
  DENIED: 'denied',
  EXPIRED: 'expired',
  CANCELLED: 'cancelled',
  APPROVED_EXECUTION_FAILED: 'approved_execution_failed',
  RETRYING: 'retrying',
  SUPERSEDED: 'superseded',
} as const;

export type ApprovalStatus = (typeof APPROVAL_STATUS)[keyof typeof APPROVAL_STATUS];
