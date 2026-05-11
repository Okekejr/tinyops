import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { SessionService } from './session.service';

@Processor('session-cleanup')
export class SessionCleanupProcessor extends WorkerHost {
  private readonly logger = new Logger(SessionCleanupProcessor.name);

  constructor(private readonly sessionService: SessionService) {
    super();
  }

  async process(_job: Job): Promise<void> {
    let totalCleaned = 0;
    let batchCount: number;
    do {
      batchCount = await this.sessionService.cleanupOldSessions();
      totalCleaned += batchCount;
    } while (batchCount >= 10_000);
    this.logger.log(`Cleaned up ${totalCleaned} expired sessions`);
  }
}
