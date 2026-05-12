export const DELETION_STATUS = {
  ACTIVE: 'active',
  PENDING_DELETION: 'pending_deletion',
} as const;

export type DeletionStatus = (typeof DELETION_STATUS)[keyof typeof DELETION_STATUS];

export const DELETION_REQUEST_STATUS = {
  PENDING: 'pending',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
  FAILED: 'failed',
} as const;

export type DeletionRequestStatus = (typeof DELETION_REQUEST_STATUS)[keyof typeof DELETION_REQUEST_STATUS];
