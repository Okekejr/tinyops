import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Param,
  Body,
  Query,
  UseGuards,
  Req,
} from '@nestjs/common';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RulesService } from './rules.service';
import { OrganizationsService } from '../organizations/organizations.service';
import type { PlanType } from '@tinyops/shared';

@Controller('api/rules')
@UseGuards(JwtGuard, OrgGuard)
export class RulesController {
  constructor(
    private readonly rulesService: RulesService,
    private readonly organizationsService: OrganizationsService,
  ) {}

  @Post()
  async create(@Req() req: AuthenticatedRequest, @Body() body: { yaml: string }) {
    const org = await this.organizationsService.findById(req.user.orgId);
    return this.rulesService.create(req.user.orgId, body.yaml, (org?.plan ?? 'free') as PlanType);
  }

  @Get()
  async list(
    @Req() req: AuthenticatedRequest,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.rulesService.findByOrg(
      req.user.orgId,
      page ? parseInt(page, 10) : undefined,
      pageSize ? parseInt(pageSize, 10) : undefined,
    );
  }

  @Get(':id')
  async findOne(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.rulesService.findByIdAndOrg(id, req.user.orgId);
  }

  @Put(':id')
  async update(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: { yaml: string },
  ) {
    const org = await this.organizationsService.findById(req.user.orgId);
    return this.rulesService.update(id, req.user.orgId, body.yaml, (org?.plan ?? 'free') as PlanType);
  }

  @Delete(':id')
  async delete(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    await this.rulesService.delete(id, req.user.orgId);
    return { success: true };
  }

  @Post(':id/toggle')
  async toggle(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.rulesService.toggle(id, req.user.orgId);
  }

  @Post(':id/test')
  async test(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const rule = await this.rulesService.findByIdAndOrg(id, req.user.orgId);
    if (!rule) return null;
    return { message: 'Dry-run completed', ruleId: id, ruleName: rule.name };
  }
}
