import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { NotificationsModule } from '../notifications/notifications.module';
import { DeletionPurgeProcessor } from './deletion-purge.processor';
import { DeletionPurgeScheduler } from './deletion-purge.scheduler';

@Module({
  imports: [
    BullModule.registerQueue({ name: 'deletion-purge' }),
    NotificationsModule,
  ],
  providers: [DeletionPurgeProcessor, DeletionPurgeScheduler],
})
export class DeletionModule {}
