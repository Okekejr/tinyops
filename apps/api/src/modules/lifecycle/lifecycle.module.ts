import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { QUEUE_NAMES } from '../../common/queue-config';
import { LifecycleEmailProcessor } from './lifecycle-email.processor';
import { LifecycleEmailService } from './lifecycle-email.service';
import { LifecycleSchedulerService } from './lifecycle-scheduler.service';
import { LifecycleStateService } from './lifecycle-state.service';
import { LifecyclePromoService } from './lifecycle-promo.service';
import { LifecycleOrphanScheduler } from './lifecycle-orphan.scheduler';
import { LifecycleEventListener } from './lifecycle-event.listener';
import { LifecycleController } from './lifecycle.controller';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [
    BullModule.registerQueue({ name: QUEUE_NAMES.LIFECYCLE_EMAILS }),
    NotificationsModule,
  ],
  controllers: [LifecycleController],
  providers: [
    LifecycleEmailProcessor,
    LifecycleEmailService,
    LifecycleSchedulerService,
    LifecycleStateService,
    LifecyclePromoService,
    LifecycleOrphanScheduler,
    LifecycleEventListener,
  ],
  exports: [LifecycleSchedulerService],
})
export class LifecycleModule {}
