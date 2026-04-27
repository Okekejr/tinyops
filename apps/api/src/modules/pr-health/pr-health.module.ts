import { Module } from '@nestjs/common';
import { PrHealthController } from './pr-health.controller';
import { PrHealthService } from './pr-health.service';
import { PrHealthSlackService } from './pr-health-slack.service';
import { PrHealthDigestService } from './pr-health-digest.service';
import { IntegrationsModule } from '../integrations/integrations.module';
import { RulesModule } from '../rules/rules.module';
import { OrganizationsModule } from '../organizations/organizations.module';

@Module({
  imports: [IntegrationsModule, RulesModule, OrganizationsModule],
  controllers: [PrHealthController],
  providers: [PrHealthService, PrHealthSlackService, PrHealthDigestService],
  exports: [PrHealthService, PrHealthSlackService, PrHealthDigestService],
})
export class PrHealthModule {}
