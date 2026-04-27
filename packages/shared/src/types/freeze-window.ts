export type FreezeWindowStatus = 'active' | 'scheduled' | 'expired' | 'ended_early';

export interface RecurrenceRule {
  frequency: 'weekly';
  daysOfWeek: number[];
  startTime: string;
  endTime: string;
}

export interface FreezeWindow {
  id: string;
  orgId: string;
  name: string;
  description?: string;
  startsAt: Date;
  endsAt: Date;
  isRecurring: boolean;
  recurrenceRule?: RecurrenceRule;
  isActive: boolean;
  createdBy?: string;
  createdAt: Date;
  updatedAt: Date;
  computedStatus?: FreezeWindowStatus;
}
