import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  Query,
  UseGuards,
  Req,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Audit } from '../../common/interceptors/audit.interceptor';
import { validate } from '../../common/validate';
import { AppException } from '../../common/app-exception';
import type { GapCause } from '@tinyops/shared';
import { EnforcementGapService } from './enforcement-gap.service';
import { PolicyEvaluationQueueService } from './policy-evaluation-queue.service';
import { PoliciesService } from './policies.service';
import { gapQuerySchema, gapExportBodySchema, gapRecheckSchema } from './dto/enforcement-gap.dto';
import { logger as rootLogger } from '../../common/logger';

const log = rootLogger.child({ service: 'EnforcementGapController' });

const MAX_RANGE_DAYS = 90;
const RECHECK_BATCH_CAP = 25;

@Controller('api/policies')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class EnforcementGapController {
  constructor(
    private readonly gapService: EnforcementGapService,
    private readonly evalQueueService: PolicyEvaluationQueueService,
    private readonly policiesService: PoliciesService,
  ) {}

  @Get('gaps')
  async getAggregateGaps(
    @Req() req: AuthenticatedRequest,
    @Query() query: Record<string, unknown>,
  ) {
    const params = validate(gapQuerySchema, query);
    this.validateDateRange(params.from, params.to);

    return this.gapService.getAggregateGaps(
      req.user.orgId,
      new Date(params.from),
      new Date(params.to),
      params.policyId,
      params.cause as GapCause | undefined,
      params.limit,
      params.offset,
    );
  }

  @Get(':id/gaps')
  async getPolicyGaps(
    @Req() req: AuthenticatedRequest,
    @Param('id') policyId: string,
    @Query() query: Record<string, unknown>,
  ) {
    const params = validate(gapQuerySchema, query);
    this.validateDateRange(params.from, params.to);

    await this.validatePolicyAccess(req.user.orgId, policyId);

    return this.gapService.getGapsForPolicy(
      req.user.orgId,
      policyId,
      new Date(params.from),
      new Date(params.to),
      params.limit,
      params.offset,
    );
  }

  @Post('gaps/export')
  @Roles('owner', 'admin')
  @HttpCode(HttpStatus.ACCEPTED)
  @Audit({ action: 'policy.gap_export', resourceType: 'policy' })
  async exportGaps(
    @Req() req: AuthenticatedRequest,
    @Body() body: Record<string, unknown>,
  ) {
    const params = validate(gapExportBodySchema, body);
    this.validateDateRange(params.from, params.to);

    const response = await this.gapService.getAggregateGaps(
      req.user.orgId,
      new Date(params.from),
      new Date(params.to),
      params.policyId,
      params.cause as GapCause | undefined,
      1000,
      0,
    );

    const csv = this.generateCsv(response.gaps);

    return {
      exportId: `gap-export-${Date.now()}`,
      status: 'completed',
      csv,
      filename: `enforcement-gaps-${params.from.split('T')[0]}-to-${params.to.split('T')[0]}.csv`,
    };
  }

  @Post('gaps/:gapId/recheck')
  @Roles('owner', 'admin')
  @HttpCode(HttpStatus.OK)
  @Audit({ action: 'policy.gap_recheck', resourceType: 'policy' })
  async recheckGap(
    @Req() req: AuthenticatedRequest,
    @Param('gapId') gapId: string,
    @Body() body: Record<string, unknown>,
  ) {
    const params = validate(gapRecheckSchema, body);

    const response = await this.gapService.getAggregateGaps(
      req.user.orgId,
      new Date(params.from),
      new Date(params.to),
    );

    const gap = response.gaps.find((g) => g.id === gapId);
    if (!gap) {
      throw new AppException({
        code: 'NOT_FOUND',
        message: 'Gap not found in the specified time range',
        status: HttpStatus.NOT_FOUND,
      });
    }

    const prsToRecheck = gap.affectedPRs
      .filter((pr) => !pr.retroChecked)
      .slice(0, RECHECK_BATCH_CAP);

    let queued = 0;
    for (const pr of prsToRecheck) {
      const count = await this.evalQueueService.queueReEvaluation(
        req.user.orgId,
        pr.repo,
        pr.prNumber,
      );
      queued += count;
    }

    const total = gap.affectedPRs.filter((pr) => !pr.retroChecked).length;

    this.gapService.invalidateCache(req.user.orgId);

    return {
      queued,
      total,
      truncated: total > RECHECK_BATCH_CAP,
      prs: prsToRecheck.map((pr) => ({ repo: pr.repo, prNumber: pr.prNumber })),
    };
  }

  @Get('has-gaps')
  async hasGaps(@Req() req: AuthenticatedRequest) {
    const now = new Date();
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const summary = await this.gapService.getSummary(req.user.orgId, thirtyDaysAgo, now);
    return { hasGaps: summary.totalGaps > 0, activeGaps: summary.totalGaps - (summary.longestGap ? 0 : 0) };
  }

  private validateDateRange(from: string, to: string): void {
    const fromDate = new Date(from);
    const toDate = new Date(to);

    if (fromDate >= toDate) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: '"from" must be before "to"',
        status: HttpStatus.BAD_REQUEST,
      });
    }

    const rangeDays = (toDate.getTime() - fromDate.getTime()) / (24 * 60 * 60 * 1000);
    if (rangeDays > MAX_RANGE_DAYS) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: `Date range cannot exceed ${MAX_RANGE_DAYS} days`,
        status: HttpStatus.BAD_REQUEST,
      });
    }
  }

  private async validatePolicyAccess(orgId: string, policyId: string): Promise<void> {
    const policy = await this.policiesService.findById(policyId, orgId);
    if (!policy) {
      throw new AppException({
        code: 'NOT_FOUND',
        message: 'Policy not found',
        status: HttpStatus.NOT_FOUND,
      });
    }
  }

  private generateCsv(gaps: Array<{ id: string; policyName: string; enforcementLevel: string; startedAt: string; endedAt: string | null; durationMs: number; cause: string; causeDetail: string; affectedPRCount: number; affectedPRs: Array<{ repo: string; prNumber: number }>; resolved: boolean }>): string {
    const headers = [
      'gap_id',
      'policy_name',
      'enforcement_level',
      'started_at',
      'ended_at',
      'duration_minutes',
      'cause',
      'cause_detail',
      'affected_pr_count',
      'affected_prs',
      'resolved',
    ];

    const rows = gaps.map((g) => [
      g.id,
      `"${g.policyName.replace(/"/g, '""')}"`,
      g.enforcementLevel,
      g.startedAt,
      g.endedAt ?? '',
      Math.round(g.durationMs / 60_000).toString(),
      g.cause,
      `"${g.causeDetail.replace(/"/g, '""')}"`,
      g.affectedPRCount.toString(),
      `"${g.affectedPRs.map((pr) => `${pr.repo}#${pr.prNumber}`).join(';')}"`,
      g.resolved.toString(),
    ]);

    return [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
  }
}
