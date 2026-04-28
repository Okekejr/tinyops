import { Module } from '@nestjs/common';
import { IntegrationsController } from './integrations.controller';
import { IntegrationsService } from './integrations.service';
import { OrgScanService } from './org-scan.service';

@Module({
  controllers: [IntegrationsController],
  providers: [IntegrationsService, OrgScanService],
  exports: [IntegrationsService],
})
export class IntegrationsModule {}
