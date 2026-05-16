import { Controller, Get, Param, Query, UseGuards, Req, HttpStatus } from '@nestjs/common';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { ExecutionsService } from './executions.service';
import { AppException } from '../../common/app-exception';
import { ParseUuidOr404Pipe } from '../../common/pipes/parse-uuid-or-404.pipe';
import { validate } from '../../common/validate';
import { paginationSchema } from '@tinyops/shared';

@Controller('api/executions')
@UseGuards(JwtGuard, OrgGuard)
export class ExecutionsController {
  constructor(private readonly executionsService: ExecutionsService) {}

  @Get()
  async list(
    @Req() req: AuthenticatedRequest,
    @Query('ruleId') ruleId?: string,
    @Query('status') status?: string,
    @Query('mode') mode?: string,
    @Query('repo') repo?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    const pagination = validate(paginationSchema, {
      page: page ?? 1,
      pageSize: pageSize ?? 20,
    });
    return this.executionsService.findByOrgId(req.user.orgId, {
      ruleId,
      status,
      mode,
      repo,
      ...pagination,
    });
  }

  @Get(':id')
  async findOne(@Req() req: AuthenticatedRequest, @Param('id', new ParseUuidOr404Pipe('Execution')) id: string) {
    const execution = await this.executionsService.findById(id);
    if (!execution || execution.orgId !== req.user.orgId) {
      throw new AppException({ code: 'NOT_FOUND', message: 'Execution not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    }
    return execution;
  }
}
