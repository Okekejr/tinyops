import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { QUEUE_NAMES } from '../../common/queue-config';
import { IntegrationsModule } from '../integrations/integrations.module';
import { SuggestionsService } from './suggestions.service';
import { SuggestionsScanService } from './suggestions-scan.service';
import { ScanSnapshotService } from './scan-snapshot.service';
import { SuggestionsScanProcessor } from './suggestions-scan.processor';
import { SuggestionsScanScheduler } from './suggestions-scan.scheduler';
import { SuggestionsController } from './suggestions.controller';

@Module({
  imports: [
    BullModule.registerQueue({ name: QUEUE_NAMES.SUGGESTIONS_SCAN }),
    IntegrationsModule,
  ],
  controllers: [SuggestionsController],
  providers: [
    SuggestionsService,
    SuggestionsScanService,
    ScanSnapshotService,
    SuggestionsScanProcessor,
    SuggestionsScanScheduler,
  ],
  exports: [SuggestionsService, SuggestionsScanService],
})
export class SuggestionsModule {}
