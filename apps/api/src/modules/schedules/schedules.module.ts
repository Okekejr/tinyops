import { Module } from '@nestjs/common';
import { BusinessHoursService } from './business-hours.service';
import { FreezeWindowService } from './freeze-window.service';
import { SchedulesController } from './schedules.controller';

@Module({
  providers: [BusinessHoursService, FreezeWindowService],
  controllers: [SchedulesController],
  exports: [BusinessHoursService, FreezeWindowService],
})
export class SchedulesModule {}
