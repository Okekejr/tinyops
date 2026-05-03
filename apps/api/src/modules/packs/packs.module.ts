import { Module } from '@nestjs/common';
import { PacksController } from './packs.controller';
import { PacksService } from './packs.service';
import { PackSettingsService } from './pack-settings.service';
import { IntegrationsModule } from '../integrations/integrations.module';
import { RulesModule } from '../rules/rules.module';
import { OrganizationsModule } from '../organizations/organizations.module';

@Module({
  imports: [IntegrationsModule, RulesModule, OrganizationsModule],
  controllers: [PacksController],
  providers: [PacksService, PackSettingsService],
  exports: [PacksService, PackSettingsService],
})
export class PacksModule {}
