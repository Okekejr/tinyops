import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ExportController } from './export.controller';
import { ExportService } from './export.service';
import { ExportProcessor } from './export.processor';
import { ExportExpiryService } from './export-expiry.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { QUEUE_NAMES } from '../../common/queue-config';

@Module({
  imports: [
    BullModule.registerQueue({
      name: QUEUE_NAMES.DATA_EXPORT,
      defaultJobOptions: {
        attempts: 2,
        backoff: { type: 'exponential', delay: 30000 },
        removeOnComplete: { count: 100 },
        removeOnFail: { count: 500 },
      },
    }),
    NotificationsModule,
  ],
  controllers: [ExportController],
  providers: [ExportService, ExportProcessor, ExportExpiryService],
})
export class ExportModule {}
