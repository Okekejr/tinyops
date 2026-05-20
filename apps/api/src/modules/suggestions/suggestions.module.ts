import { Module, forwardRef } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { QUEUE_NAMES } from '../../common/queue-config';
import { IntegrationsModule } from '../integrations/integrations.module';
import { SuggestionsService } from './suggestions.service';
import { SuggestionsScanService } from './suggestions-scan.service';
import { ScanSnapshotService } from './scan-snapshot.service';
import { SuggestionsScanProcessor } from './suggestions-scan.processor';
import { SuggestionsScanScheduler } from './suggestions-scan.scheduler';
import { SuggestionsAIService } from './ai/suggestions-ai.service';
import { AIBudgetService } from './ai/ai-budget.service';
import { CollaborativeAnalyzer } from './collaborative/collaborative.analyzer';
import { SimilarityService } from './collaborative/similarity.service';
import { SuggestionsController } from './suggestions.controller';

@Module({
  imports: [
    BullModule.registerQueue({ name: QUEUE_NAMES.SUGGESTIONS_SCAN }),
    forwardRef(() => IntegrationsModule),
  ],
  controllers: [SuggestionsController],
  providers: [
    SuggestionsService,
    SuggestionsScanService,
    ScanSnapshotService,
    SuggestionsScanProcessor,
    SuggestionsScanScheduler,
    SuggestionsAIService,
    AIBudgetService,
    CollaborativeAnalyzer,
    SimilarityService,
  ],
  exports: [SuggestionsService, SuggestionsScanService],
})
export class SuggestionsModule {}
