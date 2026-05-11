export const DELETION_STATUS = {
  ACTIVE: 'active',
  PENDING_DELETION: 'pending_deletion',
} as const;

export type DeletionStatus = (typeof DELETION_STATUS)[keyof typeof DELETION_STATUS];
