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
  startsAt: string;
  endsAt: string;
  isRecurring: boolean;
  recurrenceRule?: RecurrenceRule;
  isActive: boolean;
  createdBy?: string;
  createdByName?: string;
  endedEarlyBy?: string;
  endedEarlyByName?: string;
  endedEarlyAt?: string;
  endedEarlyReason?: string;
  createdAt: string;
  updatedAt: string;
  computedStatus?: FreezeWindowStatus;
}
