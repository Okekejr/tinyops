import { Controller, Get, Param, Query, UseGuards, Req, HttpStatus } from '@nestjs/common';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { ExecutionsService } from './executions.service';
import { AppException } from '../../common/app-exception';
import { validate } from '../../common/validate';
import { paginationSchema } from '@tinyops/shared';

@Controller('api/executions')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class ExecutionsController {
  constructor(private readonly executionsService: ExecutionsService) {}

  @Get()
  async list(
    @Req() req: AuthenticatedRequest,
    @Query('ruleId') ruleId?: string,
    @Query('status') status?: string,
    @Query('repo') repo?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    const pagination = validate(paginationSchema, { page, pageSize });
    return this.executionsService.findByOrgId(req.user.orgId, {
      ruleId,
      status,
      repo,
      page: pagination.page,
      pageSize: pagination.pageSize,
    });
  }

  @Get(':id')
  async findOne(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const execution = await this.executionsService.findById(id);
    if (!execution || execution.orgId !== req.user.orgId) {
      throw new AppException({ code: 'NOT_FOUND', message: 'Execution not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    }
    return execution;
  }
}
