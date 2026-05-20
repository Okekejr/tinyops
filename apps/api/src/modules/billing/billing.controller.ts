import {
  Controller,
  Get,
  Post,
  Body,
  Req,
  Param,
  Query,
  Inject,
  UseGuards,
  Header,
  Headers,
  Ip,
  RawBodyRequest,
  BadRequestException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';
import type IORedis from 'ioredis';
import type { Request } from 'express';
import { z } from 'zod';
import { validate } from '../../common/validate';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { BillingService } from './billing.service';
import { StripeWebhookService } from './stripe-webhook.service';
import { WebhookRateLimiter } from '../webhooks/webhook-rate-limiter';
import { AppException } from '../../common/app-exception';
import { BoundedMap } from '../../common/bounded-map';
import { CACHE_NAMES } from '../../common/cache-names';
import { ParseUuidOr404Pipe } from '../../common/pipes/parse-uuid-or-404.pipe';
import { THROTTLE_INCR_SCRIPT } from '../../common/redis/throttle-incr-script';
import { ErrorCode } from '@tinyops/shared';
import { Public } from '../auth/decorators/public.decorator';
import { logger as rootLogger } from '../../common/logger';
import { appConfig } from '../../common/app-config';
import { AnalyticsThrottleGuard } from './guards/analytics-throttle.guard';

const log = rootLogger.child({ service: 'BillingController' });

const reconcileActionSchema = z.object({
  action: z.enum(['set_past_due', 'set_unpaid']),
});

const upgradeEventSchema = z.object({
  type: z.enum([
    'upgrade_prompt_viewed', 'upgrade_prompt_dismissed', 'upgrade_prompt_clicked',
    'trial_prompt_clicked', 'checkout_started', 'checkout_completed',
    'checkout_cancelled', 'trial_started', 'trial_converted', 'trial_expired',
  ]),
  resource: z.enum(['rules', 'repos', 'integrations', 'team']),
  location: z.string().max(100),
  plan: z.string().max(20),
  metadata: z.record(z.string().max(200)).optional(),
});

const upgradeEventBatchSchema = z.array(upgradeEventSchema).min(1).max(20);

const funnelQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
});

const ALLOWED_RETURN_PREFIXES = ['/settings', '/rules', '/pr-health', '/integrations', '/dashboard'];

const checkoutSchema = z.object({
  priceId: z.string().min(1),
  successUrl: z.string()
    .max(200)
    .regex(/^\/[a-zA-Z0-9\-_/?&=%]+$/, 'Invalid URL format')
    .refine(
      (url) => !url.startsWith('//') && !url.includes('://') && !url.includes('\\'),
      'URL must be a safe relative path',
    )
    .refine(
      (url) => ALLOWED_RETURN_PREFIXES.some((prefix) => url.startsWith(prefix)),
      'URL must match an allowed application path',
    )
    .optional(),
  withTrial: z.boolean().optional(),
});

@Controller('api/billing')
export class BillingController {
  private static readonly REFRESH_WINDOW_S = 60;
  private static readonly REFRESH_MAX_HITS = 5;
  private readonly refreshFallback = new BoundedMap<string, { count: number; resetAt: number }>({
    maxSize: 200,
    ttlMs: 90_000,
    mode: 'count',
    name: CACHE_NAMES.THROTTLE_PLAN_REFRESH,
  });

  constructor(
    @Inject('REDIS') private readonly redis: IORedis | null,
    private readonly billingService: BillingService,
    private readonly webhookService: StripeWebhookService,
    private readonly rateLimiter: WebhookRateLimiter,
  ) {}

  @Post('checkout')
  @UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  async createCheckout(
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    if (!appConfig.isStripeConfigured) {
      throw new ServiceUnavailableException({
        error: 'billing_unavailable',
        message: 'Billing features are temporarily unavailable. Please contact your administrator.',
        retryAfter: null,
      });
    }
    const parsed = validate(checkoutSchema, body);
    return this.billingService.createCheckoutSession(req.user.orgId, parsed.priceId, {
      successUrl: parsed.successUrl,
      withTrial: parsed.withTrial,
    });
  }

  @Post('portal')
  @UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  async createPortal(@Req() req: AuthenticatedRequest) {
    if (!appConfig.isStripeConfigured) {
      throw new ServiceUnavailableException({
        error: 'billing_unavailable',
        message: 'Billing features are temporarily unavailable. Please contact your administrator.',
        retryAfter: null,
      });
    }
    return this.billingService.createPortalSession(req.user.orgId);
  }

  @Get('usage')
  @UseGuards(JwtGuard, OrgGuard)
  async getUsage(@Req() req: AuthenticatedRequest) {
    return this.billingService.getUsage(req.user.orgId);
  }

  @Get('status')
  @UseGuards(JwtGuard, OrgGuard)
  async getStatus(@Req() req: AuthenticatedRequest) {
    return this.billingService.getBillingStatus(req.user.orgId, req.user.userId);
  }

  @Post('downgrade-notified')
  @UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  async markDowngradeNotified(@Req() req: AuthenticatedRequest) {
    return this.billingService.markDowngradeNotified(req.user.orgId);
  }

  @Post('restore-rules')
  @UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  async restoreRules(@Req() req: AuthenticatedRequest) {
    return this.billingService.retryRuleRestoration(req.user.orgId, req.user.userId);
  }

  @Post('refresh-plan')
  @UseGuards(JwtGuard, OrgGuard)
  async refreshPlan(@Req() req: AuthenticatedRequest) {
    await this.checkRefreshRateLimit(req.user.orgId);
    return this.billingService.refreshPlanCache(req.user.orgId);
  }

  private async checkRefreshRateLimit(orgId: string): Promise<void> {
    const redisKey = `throttle:plan-refresh:${orgId}`;
    if (this.redis) {
      try {
        const count = await this.redis.eval(
          THROTTLE_INCR_SCRIPT, 1, redisKey, String(BillingController.REFRESH_WINDOW_S),
        ) as number;
        if (count > BillingController.REFRESH_MAX_HITS) {
          const ttl = await this.redis.ttl(redisKey);
          const retryAfter = Math.max(ttl, 1);
          throw new AppException({
            code: ErrorCode.RATE_LIMITED,
            message: 'Plan refresh rate limit reached. Try again shortly.',
            status: HttpStatus.TOO_MANY_REQUESTS,
            details: { retryAfter, retryAfterMs: retryAfter * 1000, resource: 'plan-refresh', limit: BillingController.REFRESH_MAX_HITS, window: '60 seconds' },
            recoverable: true,
            recoveryHint: `You can refresh again in ${retryAfter} seconds.`,
          });
        }
        return;
      } catch (err) {
        if (err instanceof AppException) throw err;
        log.error({ err: String(err), orgId }, 'Redis plan refresh rate limit failed, using fallback');
      }
    }
    this.checkRefreshFallback(orgId);
  }

  private checkRefreshFallback(orgId: string): void {
    const key = `plan-refresh:${orgId}`;
    const now = Date.now();
    const entry = this.refreshFallback.get(key);
    if (!entry || now > entry.resetAt) {
      this.refreshFallback.set(key, { count: 1, resetAt: now + BillingController.REFRESH_WINDOW_S * 1000 });
      return;
    }
    if (entry.count >= BillingController.REFRESH_MAX_HITS) {
      const retryAfter = Math.max(Math.ceil((entry.resetAt - now) / 1000), 1);
      throw new AppException({
        code: ErrorCode.RATE_LIMITED,
        message: 'Plan refresh rate limit reached. Try again shortly.',
        status: HttpStatus.TOO_MANY_REQUESTS,
        details: { retryAfter, retryAfterMs: retryAfter * 1000, resource: 'plan-refresh', limit: BillingController.REFRESH_MAX_HITS, window: '60 seconds' },
        recoverable: true,
        recoveryHint: `You can refresh again in ${retryAfter} seconds.`,
      });
    }
    entry.count++;
  }

  @Get('webhook-status')
  @UseGuards(JwtGuard, OrgGuard)
  async getWebhookStatus(@Req() req: AuthenticatedRequest) {
    return this.webhookService.getLastProcessedAt(req.user.orgId);
  }

  @Get('events')
  @UseGuards(JwtGuard, OrgGuard)
  async getBillingEvents(@Req() req: AuthenticatedRequest, @Query('cursor') cursor?: string) {
    const cursorSchema = z.coerce.number().int().min(0).optional();
    const parsed = cursorSchema.safeParse(cursor);
    if (!parsed.success) {
      throw new BadRequestException('Invalid cursor');
    }
    return this.billingService.getBillingEvents(req.user.orgId, parsed.data);
  }

  @Post('sync')
  @UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  async syncBillingWithStripe(@Req() req: AuthenticatedRequest) {
    return this.billingService.syncOrgBillingWithStripe(req.user.orgId);
  }

  @Get('health')
  @UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  async getBillingHealth(@Req() req: AuthenticatedRequest) {
    const health = await this.billingService.getBillingHealthData(req.user.orgId);
    const dedupMode = this.webhookService.getDedupMode();
    const lastProcessed = await this.webhookService.getLastProcessedAt(req.user.orgId);
    const fallbackCount = await this.webhookService.getFallbackCount();
    const sparkline = await this.billingService.getBillingEventSparkline(req.user.orgId);
    return {
      ...health,
      dedupMode,
      lastProcessedAt: lastProcessed.lastProcessedAt,
      fallbackCount,
      sparkline,
    };
  }

  @Post('reconcile/start')
  @UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
  @Roles('owner')
  async startBillingReconciliation(@Req() req: AuthenticatedRequest) {
    return this.billingService.startReconciliation(req.user.orgId);
  }

  @Get('reconcile/status/:jobId')
  @UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
  @Roles('owner')
  async getReconciliationStatus(
    @Req() req: AuthenticatedRequest,
    @Param('jobId', new ParseUuidOr404Pipe('Reconciliation job')) jobId: string,
  ) {
    const result = this.billingService.getReconciliationStatus(jobId, req.user.orgId);
    if (!result) {
      throw new AppException({ code: 'NOT_FOUND', message: 'Reconciliation job not found.', status: HttpStatus.NOT_FOUND, recoverable: false });
    }
    return result;
  }

  @Post('reconcile/fix')
  @UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
  @Roles('owner')
  async fixBillingReconciliation(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.billingService.fixBillingDrift(req.user.orgId, body);
  }

  @Public()
  @Post('webhooks/stripe')
  async handleWebhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('stripe-signature') signature: string,
    @Ip() ip: string,
  ) {
    const limit = await this.rateLimiter.checkLimit(`stripe-wh:${ip}`, 30);
    if (!limit.allowed) {
      throw new AppException({
        code: 'RATE_LIMITED',
        message: 'Too many requests',
        status: HttpStatus.TOO_MANY_REQUESTS,
      });
    }

    if (!signature) throw new AppException({ code: 'VALIDATION_FAILED', message: 'Missing stripe-signature header', status: HttpStatus.BAD_REQUEST });

    const rawBody = req.rawBody;
    if (!rawBody) throw new AppException({ code: 'VALIDATION_FAILED', message: 'Missing raw body', status: HttpStatus.BAD_REQUEST });

    const event = this.webhookService.verifyAndConstruct(rawBody, signature);

    try {
      return await this.webhookService.handleEvent(event);
    } catch (error) {
      if (error instanceof AppException) throw error;
      log.error({ error: String(error), eventId: event.id, eventType: event.type }, 'Stripe webhook handler failed — returning 503 for retry');
      throw new AppException({
        code: 'SERVICE_UNAVAILABLE',
        message: 'Webhook processing failed, Stripe will retry',
        status: HttpStatus.SERVICE_UNAVAILABLE,
      });
    }
  }

  // ── Analytics Endpoints ─────────────────────────────────────────────

  @Post('analytics/event')
  @UseGuards(JwtGuard, OrgGuard, RolesGuard, AnalyticsThrottleGuard)
  @Roles('owner', 'admin', 'member')
  async trackEvent(
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const event = validate(upgradeEventSchema, body);
    await this.billingService.trackUpgradeEvent(req.user.orgId, req.user.userId, event);
    return {};
  }

  @Post('analytics/events')
  @UseGuards(JwtGuard, OrgGuard, RolesGuard, AnalyticsThrottleGuard)
  @Roles('owner', 'admin', 'member')
  async trackEvents(
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const events = validate(upgradeEventBatchSchema, body);
    await this.billingService.trackUpgradeEvents(req.user.orgId, req.user.userId, events);
    return {};
  }

  @Get('analytics/funnel')
  @UseGuards(JwtGuard, OrgGuard, RolesGuard)
  @Roles('owner')
  async getFunnel(@Req() req: AuthenticatedRequest, @Query() query: unknown) {
    const { days } = validate(funnelQuerySchema, query);
    return this.billingService.getUpgradeFunnel(req.user.orgId, days);
  }

  // ── Admin Reconciliation (Legacy — deprecated, use reconcile/* endpoints) ───────────

  @Get('admin/reconciliation/mismatches')
  @UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
  @Roles('owner')
  @Header('Deprecation', 'true')
  @Header('Sunset', 'Wed, 01 Jul 2026 00:00:00 GMT')
  @Header('Link', '</api/billing/reconcile/start>; rel="successor-version"')
  async getReconciliationMismatches(@Req() req: AuthenticatedRequest) {
    log.info({ orgId: req.user.orgId, userId: req.user.userId }, 'Legacy reconciliation mismatches endpoint accessed');
    return this.billingService.getReconciliationMismatches(req.user.orgId);
  }

  @Post('admin/reconciliation/resolve')
  @UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
  @Roles('owner')
  @Header('Deprecation', 'true')
  @Header('Sunset', 'Wed, 01 Jul 2026 00:00:00 GMT')
  @Header('Link', '</api/billing/reconcile/fix>; rel="successor-version"')
  async resolveReconciliationMismatch(
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const { action } = validate(reconcileActionSchema, body);
    log.info({ orgId: req.user.orgId, userId: req.user.userId, action }, 'Legacy reconciliation resolve endpoint accessed');
    return this.billingService.resolveReconciliationMismatch(req.user.orgId, action);
  }
}
