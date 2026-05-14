import { Module } from '@nestjs/common';
import { ApiKeysService } from './api-keys.service';
import { ApiKeysController } from './api-keys.controller';
import { ApiKeyRateLimiter } from './api-key-rate-limiter';
import { OrgPlanService } from '../../common/services/org-plan.service';

@Module({
  controllers: [ApiKeysController],
  providers: [ApiKeysService, ApiKeyRateLimiter, OrgPlanService],
  exports: [ApiKeysService, ApiKeyRateLimiter, OrgPlanService],
})
export class ApiKeysModule {}
