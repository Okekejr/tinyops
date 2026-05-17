import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  UseGuards,
  Req,
  HttpStatus,
} from '@nestjs/common';
import { z } from 'zod';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { TeamService } from './team.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { getDb, users } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import type { PlanType } from '@tinyops/shared';
import {
  sendInvitationSchema,
  changeMemberRoleSchema,
  acceptInvitationSchema,
  transferOwnershipSchema,
  updateApprovalSettingsSchema,
  paginationSchema,
  invitationStatusSchema,
  activityCategorySchema,
} from '@tinyops/shared';
import { validate } from '../../common/validate';
import { AppException } from '../../common/app-exception';
import { SkipOrgCheck } from '../auth/decorators/skip-org-check.decorator';

@Controller('api/team')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class TeamController {
  constructor(
    private readonly teamService: TeamService,
    private readonly organizationsService: OrganizationsService,
  ) {}

  @Get('members')
  async listMembers(
    @Req() req: AuthenticatedRequest,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('search') search?: string,
    @Query('role') role?: string,
  ) {
    const validated = paginationSchema.parse({ page, pageSize });
    return this.teamService.listMembers(req.user.orgId, {
      page: validated.page,
      pageSize: validated.pageSize,
      search: search?.trim() || undefined,
      role: role === 'all' ? undefined : role,
    });
  }

  @Get('members/stats')
  async getMemberStats(@Req() req: AuthenticatedRequest) {
    return this.teamService.getMemberStats(req.user.orgId);
  }

  @Post('invitations')
  @Roles('owner', 'admin')
  async sendInvitation(
    @Req() req: AuthenticatedRequest,
    @Body() body: Record<string, unknown>,
  ) {
    const { email, role } = validate(sendInvitationSchema, body);
    const org = await this.organizationsService.findById(req.user.orgId);
    return this.teamService.sendInvitation(
      req.user.orgId,
      email,
      role,
      req.user.userId,
      (org?.plan ?? 'free') as PlanType,
    );
  }

  @Get('invitations')
  @Roles('owner', 'admin')
  async listInvitations(
    @Req() req: AuthenticatedRequest,
    @Query('status') status?: string,
  ) {
    const validatedStatus = status ? validate(invitationStatusSchema, status) : undefined;
    return this.teamService.listInvitations(req.user.orgId, validatedStatus);
  }

  @Post('invitations/:id/resend')
  @Roles('owner', 'admin')
  async resendInvitation(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
  ) {
    return this.teamService.resendInvitation(req.user.orgId, id);
  }

  @Delete('invitations/:id')
  @Roles('owner', 'admin')
  async revokeInvitation(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
  ) {
    return this.teamService.revokeInvitation(req.user.orgId, id);
  }

  @Get('invitations/preview')
  @SkipOrgCheck()
  async getInvitationPreview(
    @Req() req: AuthenticatedRequest,
    @Query('token') token?: string,
  ) {
    const parsed = z.object({ token: z.string().min(1) }).safeParse({ token });
    if (!parsed.success) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Token is required',
        status: HttpStatus.BAD_REQUEST,
      });
    }
    return this.teamService.getInvitationPreview(parsed.data.token, req.user.userId);
  }

  @Post('invitations/accept')
  @SkipOrgCheck()
  async acceptInvitation(
    @Req() req: AuthenticatedRequest,
    @Body() body: Record<string, unknown>,
  ) {
    const parsed = acceptInvitationSchema.safeParse(body);
    if (!parsed.success) {
      const fieldError = parsed.error.issues[0]?.message ?? 'Invalid invitation link';
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: fieldError,
        status: HttpStatus.BAD_REQUEST,
      });
    }
    const { token } = parsed.data;

    const db = getDb();
    const [user] = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, req.user.userId))
      .limit(1);

    if (!user) {
      throw new AppException({
        code: 'NOT_FOUND',
        message: 'Unable to verify your account. Please sign out and sign in again, then retry.',
        status: HttpStatus.NOT_FOUND,
        recoverable: false,
      });
    }

    if (!user.email) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Your account does not have an email address. Please add one in Settings before accepting invitations.',
        status: HttpStatus.BAD_REQUEST,
        recoverable: true,
      });
    }

    return this.teamService.acceptInvitation(
      token,
      req.user.userId,
      user.email,
    );
  }

  @Patch('members/:id/role')
  @Roles('owner', 'admin')
  async changeRole(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const { role } = validate(changeMemberRoleSchema, body);
    return this.teamService.changeRole(
      req.user.orgId,
      id,
      role,
      req.user.userId,
      req.user.orgRole,
    );
  }

  @Delete('members/:id')
  @Roles('owner', 'admin')
  async removeMember(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
  ) {
    return this.teamService.removeMember(
      req.user.orgId,
      id,
      req.user.userId,
    );
  }

  @Post('transfer-ownership')
  @Roles('owner')
  async transferOwnership(
    @Req() req: AuthenticatedRequest,
    @Body() body: Record<string, unknown>,
  ) {
    const { newOwnerId } = validate(transferOwnershipSchema, body);
    return this.teamService.transferOwnership(
      req.user.orgId,
      newOwnerId,
      req.user.userId,
    );
  }

  @Get('admins')
  @Roles('owner')
  async listAdmins(@Req() req: AuthenticatedRequest) {
    return this.teamService.listAdmins(req.user.orgId);
  }

  @Get('approval-settings')
  @Roles('owner', 'admin')
  async getApprovalSettings(@Req() req: AuthenticatedRequest) {
    return this.teamService.getApprovalSettings(req.user.orgId);
  }

  @Post('approval-settings')
  @Roles('owner', 'admin')
  async updateApprovalSettings(
    @Req() req: AuthenticatedRequest,
    @Body() body: Record<string, unknown>,
  ) {
    const settings = validate(updateApprovalSettingsSchema, body);
    return this.teamService.updateApprovalSettings(req.user.orgId, settings);
  }

  @Get('activity')
  async getActivity(
    @Req() req: AuthenticatedRequest,
    @Query('since') since?: string,
    @Query('pageSize') pageSize?: string,
    @Query('filter') filter?: string,
  ) {
    const { pageSize: ps } = validate(paginationSchema, { page: 1, pageSize: pageSize ?? 20 });
    const sinceDate = since ? new Date(since) : undefined;
    const validSince = sinceDate && !isNaN(sinceDate.getTime()) ? sinceDate : undefined;
    const validatedFilter = filter && filter !== 'all'
      ? validate(activityCategorySchema, filter)
      : undefined;
    return this.teamService.getActivity(req.user.orgId, {
      since: validSince,
      pageSize: ps,
      filter: validatedFilter,
    });
  }
}

@Controller('api/audit-log')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class AuditLogController {
  constructor(private readonly teamService: TeamService) {}

  @Get('health')
  async getHealth(@Req() req: AuthenticatedRequest) {
    return this.teamService.getAuditHealth(req.user.orgId);
  }

  @Get('failed-events')
  @Roles('owner', 'admin')
  async getFailedEvents(@Req() req: AuthenticatedRequest) {
    return this.teamService.getFailedAuditEvents(req.user.orgId);
  }

  @Get()
  async search(
    @Req() req: AuthenticatedRequest,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('action') action?: string,
    @Query('actorId') actorId?: string,
    @Query('resourceType') resourceType?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('search') search?: string,
  ) {
    const parsedFrom = from ? new Date(from) : undefined;
    const parsedTo = to ? new Date(to) : undefined;
    return this.teamService.searchAuditLog(req.user.orgId, {
      ...validate(paginationSchema, { page: page ?? 1, pageSize: pageSize ?? 20 }),
      action,
      actorId,
      resourceType,
      from: parsedFrom && !isNaN(parsedFrom.getTime()) ? parsedFrom : undefined,
      to: parsedTo && !isNaN(parsedTo.getTime()) ? parsedTo : undefined,
      search,
    });
  }

  @Get('export')
  @Roles('owner', 'admin')
  async exportCsv(
    @Req() req: AuthenticatedRequest,
    @Query('action') action?: string,
    @Query('actorId') actorId?: string,
    @Query('resourceType') resourceType?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const parsedFrom = from ? new Date(from) : undefined;
    const parsedTo = to ? new Date(to) : undefined;
    return this.teamService.exportAuditLog(req.user.orgId, {
      action,
      actorId,
      resourceType,
      from: parsedFrom && !isNaN(parsedFrom.getTime()) ? parsedFrom : undefined,
      to: parsedTo && !isNaN(parsedTo.getTime()) ? parsedTo : undefined,
    });
  }
}
