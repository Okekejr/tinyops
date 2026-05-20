import { Controller, Get, Post, Body, Param, Query, UseGuards, Req, HttpStatus } from '@nestjs/common';
import { Public } from '../auth/decorators/public.decorator';
import { ApiKeyGuard, type ApiKeyAuthenticatedRequest } from '../auth/guards/api-key.guard';
import { Audit } from '../../common/interceptors/audit.interceptor';
import { AppException } from '../../common/app-exception';
import { validate } from '../../common/validate';
import { ruleBodySchema } from '../rules/dto/rule-body.dto';
import {
  uuidParamSchema,
  mcpSetModeBodySchema,
  mcpDeleteConfirmBodySchema,
  mcpDeleteRuleBodySchema,
} from './dto/mcp-body.dto';
import { McpService } from './mcp.service';

@Controller('api/mcp')
@Public()
@UseGuards(ApiKeyGuard)
export class McpController {
  constructor(private readonly mcpService: McpService) {}

  @Get('rules')
  async listRules(@Req() req: ApiKeyAuthenticatedRequest, @Query() query: { page?: string; mode?: string; triggerType?: string }) {
    return this.mcpService.listRules(req.apiKey.orgId, query);
  }

  @Get('rules/:id')
  async getRule(@Req() req: ApiKeyAuthenticatedRequest, @Param('id') id: string) {
    return this.mcpService.getRule(req.apiKey.orgId, id);
  }

  @Post('rules')
  @Audit({
    action: 'mcp.rule.created',
    resourceType: 'rule',
    getMetadata: (body, _result) => ({ source: 'mcp', yaml: (body as { yaml?: string }).yaml?.slice(0, 200) }),
  })
  async createRule(@Req() req: ApiKeyAuthenticatedRequest, @Body() body: unknown) {
    this.requireScope(req, 'write');
    const { yaml } = validate(ruleBodySchema, body);
    return this.mcpService.createRule(req.apiKey.orgId, req.apiKey.id, yaml);
  }

  @Post('rules/:id/update')
  @Audit({ action: 'mcp.rule.updated', resourceType: 'rule' })
  async updateRule(@Req() req: ApiKeyAuthenticatedRequest, @Param('id') id: string, @Body() body: unknown) {
    this.requireScope(req, 'write');
    const validId = this.validateId(id);
    const { yaml } = validate(ruleBodySchema, body);
    return this.mcpService.updateRule(req.apiKey.orgId, validId, yaml);
  }

  @Post('rules/:id/promote')
  @Audit({ action: 'mcp.rule.promoted', resourceType: 'rule' })
  async promoteRule(@Req() req: ApiKeyAuthenticatedRequest, @Param('id') id: string) {
    this.requireScope(req, 'write');
    const validId = this.validateId(id);
    return this.mcpService.promoteRule(req.apiKey.orgId, validId);
  }

  @Post('rules/:id/mode')
  @Audit({ action: 'mcp.rule.mode_changed', resourceType: 'rule' })
  async setRuleMode(@Req() req: ApiKeyAuthenticatedRequest, @Param('id') id: string, @Body() body: unknown) {
    this.requireScope(req, 'write');
    const validId = this.validateId(id);
    const { mode } = validate(mcpSetModeBodySchema, body);
    return this.mcpService.setRuleMode(req.apiKey.orgId, validId, mode);
  }

  @Post('rules/validate')
  async validateRule(@Req() req: ApiKeyAuthenticatedRequest, @Body() body: unknown) {
    this.requireScope(req, 'write');
    const { yaml } = validate(ruleBodySchema, body);
    return this.mcpService.validateRule(yaml);
  }

  @Post('rules/:id/test')
  async testRule(@Req() req: ApiKeyAuthenticatedRequest, @Param('id') id: string) {
    this.requireScope(req, 'write');
    const validId = this.validateId(id);
    return this.mcpService.testRule(req.apiKey.orgId, validId);
  }

  @Post('rules/delete-confirm')
  async deleteConfirm(@Req() req: ApiKeyAuthenticatedRequest, @Body() body: unknown) {
    this.requireScope(req, 'write');
    const { ruleId } = validate(mcpDeleteConfirmBodySchema, body);
    return this.mcpService.generateDeleteToken(req.apiKey.orgId, ruleId);
  }

  @Post('rules/delete')
  @Audit({ action: 'mcp.rule.deleted', resourceType: 'rule' })
  async deleteRule(@Req() req: ApiKeyAuthenticatedRequest, @Body() body: unknown) {
    this.requireScope(req, 'write');
    const { ruleId, confirmationToken } = validate(mcpDeleteRuleBodySchema, body);
    return this.mcpService.executeDelete(req.apiKey.orgId, ruleId, confirmationToken);
  }

  @Get('executions')
  async listExecutions(@Req() req: ApiKeyAuthenticatedRequest, @Query() query: { ruleId?: string; status?: string; page?: string; pageSize?: string }) {
    return this.mcpService.listExecutions(req.apiKey.orgId, query);
  }

  @Get('executions/:id')
  async getExecution(@Req() req: ApiKeyAuthenticatedRequest, @Param('id') id: string) {
    return this.mcpService.getExecution(req.apiKey.orgId, id);
  }

  @Get('usage')
  async getUsage(@Req() req: ApiKeyAuthenticatedRequest) {
    return this.mcpService.getUsage(req.apiKey.orgId, req.apiKey.id);
  }

  @Get('resources/providers')
  async getProviders(@Req() req: ApiKeyAuthenticatedRequest) {
    return this.mcpService.getProviders(req.apiKey.orgId);
  }

  @Get('resources/plan-limits')
  async getPlanLimits(@Req() req: ApiKeyAuthenticatedRequest) {
    return this.mcpService.getPlanLimits(req.apiKey.orgId);
  }

  private validateId(id: string): string {
    const result = uuidParamSchema.safeParse(id);
    if (!result.success) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Invalid rule ID format. Must be a valid UUID.',
        status: HttpStatus.BAD_REQUEST,
        details: { fields: { id: 'Must be a valid UUID' } },
      });
    }
    return result.data;
  }

  private requireScope(req: ApiKeyAuthenticatedRequest, minimum: 'write' | 'admin'): void {
    const scopeLevel: Record<string, number> = { read: 0, write: 1, admin: 2 };
    if ((scopeLevel[req.apiKey.scope] ?? 0) < scopeLevel[minimum]) {
      throw new AppException({
        code: 'SCOPE_INSUFFICIENT',
        message: `This action requires "${minimum}" scope. Your API key has "${req.apiKey.scope}" scope.`,
        status: HttpStatus.FORBIDDEN,
        recoverable: false,
      });
    }
  }
}
