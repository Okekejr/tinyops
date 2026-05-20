import { Module } from '@nestjs/common';
import { McpController } from './mcp.controller';
import { McpService } from './mcp.service';
import { RulesModule } from '../rules/rules.module';
import { ExecutionsModule } from '../executions/executions.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { ApiKeysModule } from '../api-keys/api-keys.module';
import { EngineModule } from '../engine/engine.module';

@Module({
  imports: [RulesModule, ExecutionsModule, IntegrationsModule, ApiKeysModule, EngineModule],
  controllers: [McpController],
  providers: [McpService],
})
export class McpModule {}
