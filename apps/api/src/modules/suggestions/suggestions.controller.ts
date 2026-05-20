import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  Query,
  Req,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { z, ZodError } from 'zod';
import { SuggestionsService } from './suggestions.service';
import { SuggestionsScanService } from './suggestions-scan.service';
import { JwtGuard, AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { AppException } from '../../common/app-exception';

function parseOrThrow<T>(schema: z.ZodType<T>, data: unknown): T {
  try {
    return schema.parse(data);
  } catch (err) {
    if (err instanceof ZodError) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: err.errors.map((e) => e.message).join(', '),
        status: HttpStatus.BAD_REQUEST,
      });
    }
    throw err;
  }
}

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
  source: z.enum(['github', 'vercel', 'supabase']).optional(),
  category: z.enum(['problem', 'optimization', 'cleanup']).optional(),
  sort: z.enum(['priority', 'confidence', 'newest']).default('priority'),
});

const dismissBodySchema = z.object({
  reason: z.enum(['not_relevant', 'already_handled', 'handled_differently', 'too_noisy', 'will_handle_later']).optional(),
});

const snoozeBodySchema = z.object({
  days: z.union([z.literal(7), z.literal(14), z.literal(30)]),
});

const acceptBodySchema = z.object({
  name: z.string().trim().min(1).max(255).optional(),
});

@Controller('api/suggestions')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class SuggestionsController {
  constructor(
    private readonly suggestionsService: SuggestionsService,
    private readonly scanService: SuggestionsScanService,
  ) {}

  @Get()
  async list(@Req() req: AuthenticatedRequest, @Query() query: Record<string, string>) {
    const parsed = parseOrThrow(listQuerySchema, query);
    return this.suggestionsService.listActive(req.user.orgId, parsed);
  }

  @Get('count')
  async getCount(@Req() req: AuthenticatedRequest) {
    const count = await this.suggestionsService.getActiveCount(req.user.orgId);
    return { count };
  }

  @Get('dismissed')
  async listDismissed(@Req() req: AuthenticatedRequest, @Query() query: Record<string, string>) {
    const page = parseOrThrow(z.coerce.number().int().min(1).default(1), query.page);
    const pageSize = parseOrThrow(z.coerce.number().int().min(1).max(50).default(20), query.pageSize);
    return this.suggestionsService.listDismissed(req.user.orgId, page, pageSize);
  }

  @Get('budget')
  async getBudget(@Req() req: AuthenticatedRequest) {
    const budget = await this.suggestionsService.getBudget(req.user.orgId);
    return budget ?? {};
  }

  @Get(':id')
  async getById(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const suggestion = await this.suggestionsService.getById(req.user.orgId, id);
    if (!suggestion) {
      throw new AppException({
        code: 'NOT_FOUND',
        message: 'Suggestion not found',
        status: HttpStatus.NOT_FOUND,
      });
    }
    return suggestion;
  }

  @Post(':id/dismiss')
  @HttpCode(HttpStatus.OK)
  async dismiss(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const parsed = parseOrThrow(dismissBodySchema, body);
    await this.suggestionsService.dismiss(req.user.orgId, id, req.user.userId, parsed.reason);
    return { success: true };
  }

  @Post(':id/snooze')
  @HttpCode(HttpStatus.OK)
  async snooze(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const parsed = parseOrThrow(snoozeBodySchema, body);
    await this.suggestionsService.snooze(req.user.orgId, id, parsed.days);
    return { success: true };
  }

  @Post(':id/accept')
  @HttpCode(HttpStatus.OK)
  async accept(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const parsed = parseOrThrow(acceptBodySchema, body);
    const result = await this.suggestionsService.accept(
      req.user.orgId,
      id,
      req.user.userId,
      { name: parsed.name },
    );

    if ('error' in result) {
      const codeMap: Record<number, string> = { 402: 'PLAN_LIMIT_EXCEEDED', 404: 'NOT_FOUND', 409: 'CONFLICT' };
      throw new AppException({
        code: (codeMap[result.code] ?? 'VALIDATION_FAILED') as import('@tinyops/shared').ErrorCode,
        message: result.error,
        status: result.code,
      });
    }

    return result;
  }

  @Post(':id/restore')
  @HttpCode(HttpStatus.OK)
  async restore(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    await this.suggestionsService.restore(req.user.orgId, id);
    return { success: true };
  }

  @Post('scan')
  @Roles('owner', 'admin')
  @HttpCode(HttpStatus.OK)
  async triggerScan(@Req() req: AuthenticatedRequest) {
    const results = await this.scanService.scanOrg(req.user.orgId, 'manual');
    return { count: results.length };
  }
}
