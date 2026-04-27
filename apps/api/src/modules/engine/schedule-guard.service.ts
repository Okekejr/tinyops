import { Injectable } from '@nestjs/common';
import {
  evaluateScheduleGuard,
  type ScheduleGuard,
  type ScheduleGuardResult,
} from '@tinyops/shared';
import { BusinessHoursService } from '../schedules/business-hours.service';
import { FreezeWindowService } from '../schedules/freeze-window.service';
import type { StoredRule } from './executor.service';

@Injectable()
export class ScheduleGuardService {
  constructor(
    private readonly businessHoursService: BusinessHoursService,
    private readonly freezeWindowService: FreezeWindowService,
  ) {}

  async evaluate(
    rule: StoredRule,
    orgId: string,
  ): Promise<ScheduleGuardResult> {
    const guard = rule.scheduleGuard as ScheduleGuard | null | undefined;
    if (!guard) return { allowed: true };

    const { schedule, timezone } = await this.businessHoursService.getScheduleAndTimezone(orgId);

    let activeFreezeWindow: { name: string; endsAt: Date } | null = null;
    if (guard.excludeFreezeWindows) {
      const { frozen, activeWindow } = await this.freezeWindowService.isCurrentlyFrozen(orgId);
      if (frozen && activeWindow) {
        activeFreezeWindow = activeWindow;
      }
    }

    return evaluateScheduleGuard(
      guard,
      schedule,
      timezone,
      new Date(),
      activeFreezeWindow,
    );
  }
}
