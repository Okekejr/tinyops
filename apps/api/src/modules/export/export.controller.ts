import { Controller, Get, Post, Body, Param, UseGuards, Req } from '@nestjs/common';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { ExportService } from './export.service';
import { ParseUuidOr404Pipe } from '../../common/pipes/parse-uuid-or-404.pipe';
import { validate } from '../../common/validate';
import { requestExportSchema } from '@tinyops/shared';

@Controller('api/export')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class ExportController {
  constructor(private readonly exportService: ExportService) {}

  @Post('request')
  @Roles('owner', 'admin')
  async requestExport(
    @Req() req: AuthenticatedRequest,
    @Body() body: Record<string, unknown>,
  ) {
    const { includes } = validate(requestExportSchema, body);
    return this.exportService.requestExport(req.user.orgId, req.user.userId, includes);
  }

  @Get('status/:exportId')
  @Roles('owner', 'admin')
  async getStatus(
    @Req() req: AuthenticatedRequest,
    @Param('exportId', new ParseUuidOr404Pipe('Export')) exportId: string,
  ) {
    return this.exportService.getExportStatus(req.user.orgId, exportId);
  }

  @Get('download/:exportId')
  @Roles('owner', 'admin')
  async getDownloadUrl(
    @Req() req: AuthenticatedRequest,
    @Param('exportId', new ParseUuidOr404Pipe('Export')) exportId: string,
  ) {
    return this.exportService.getDownloadUrl(req.user.orgId, exportId);
  }

  @Get('history')
  @Roles('owner', 'admin')
  async getHistory(@Req() req: AuthenticatedRequest) {
    return this.exportService.getExportHistory(req.user.orgId);
  }

  @Get('preview')
  @Roles('owner', 'admin')
  async getPreview(@Req() req: AuthenticatedRequest) {
    return this.exportService.getExportPreview(req.user.orgId);
  }

  @Get('rate-limit')
  @Roles('owner', 'admin')
  async getRateLimit(@Req() req: AuthenticatedRequest) {
    return this.exportService.getRateLimitInfo(req.user.orgId);
  }

  @Post('cancel/:exportId')
  @Roles('owner', 'admin')
  async cancelExport(
    @Req() req: AuthenticatedRequest,
    @Param('exportId', new ParseUuidOr404Pipe('Export')) exportId: string,
  ) {
    return this.exportService.cancelExport(req.user.orgId, exportId);
  }
}
