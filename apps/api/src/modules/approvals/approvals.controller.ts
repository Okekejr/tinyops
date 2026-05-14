import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  Query,
  UseGuards,
  Req,
} from '@nestjs/common';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { ApprovalsService } from './approvals.service';
import { validate } from '../../common/validate';
import { approvalRequestSchema, approvalCommentSchema, paginationSchema } from '@tinyops/shared';

@Controller('api/approvals')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class ApprovalsController {
  constructor(private readonly approvalsService: ApprovalsService) {}

  @Post()
  async requestApproval(
    @Req() req: AuthenticatedRequest,
    @Body() body: Record<string, unknown>,
  ) {
    const validated = validate(approvalRequestSchema, body);
    return this.approvalsService.requestApproval({
      orgId: req.user.orgId,
      ruleId: validated.ruleId,
      requestedBy: req.user.userId,
      actionType: validated.actionType,
      notes: validated.notes,
    });
  }

  @Get()
  async list(
    @Req() req: AuthenticatedRequest,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    const { page: p, pageSize: ps } = validate(paginationSchema, { page: page ?? 1, pageSize: pageSize ?? 20 });
    return this.approvalsService.listByOrg(req.user.orgId, status, p, ps);
  }

  @Get('for-rule/:ruleId')
  async getPendingForRule(
    @Req() req: AuthenticatedRequest,
    @Param('ruleId') ruleId: string,
  ) {
    return this.approvalsService.getPendingForRule(ruleId, req.user.orgId);
  }

  @Get('for-rule/:ruleId/failed')
  async getFailedForRule(
    @Req() req: AuthenticatedRequest,
    @Param('ruleId') ruleId: string,
  ) {
    return (await this.approvalsService.getFailedForRule(ruleId, req.user.orgId)) ?? {};
  }

  @Get('pending-count')
  async getPendingCount(@Req() req: AuthenticatedRequest) {
    const count = await this.approvalsService.getPendingCount(req.user.orgId);
    return { count };
  }

  @Get(':id')
  async findById(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
  ) {
    return this.approvalsService.findById(id, req.user.orgId);
  }

  @Post(':id/approve')
  @Roles('owner', 'admin')
  async approve(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const validated = validate(approvalCommentSchema, body ?? {});
    return this.approvalsService.approve(id, req.user.orgId, req.user.userId, validated.comment);
  }

  @Post(':id/deny')
  @Roles('owner', 'admin')
  async deny(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const validated = validate(approvalCommentSchema, body ?? {});
    return this.approvalsService.deny(id, req.user.orgId, req.user.userId, validated.comment);
  }

  @Post(':id/retry')
  @Roles('owner', 'admin')
  async retry(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
  ) {
    return this.approvalsService.retryExecution(id, req.user.orgId, req.user.userId);
  }

  @Post(':id/cancel')
  async cancel(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
  ) {
    return this.approvalsService.cancelApproval(id, req.user.orgId, req.user.userId);
  }

  @Post(':id/resend-notification')
  @Roles('owner', 'admin')
  async resendNotification(
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.approvalsService.resendNotification(id, req.user.orgId);
  }
}
