import {
  Controller,
  Get,
  Post,
  Body,
  Req,
  Param,
  Query,
  UseGuards,
  Header,
  Headers,
  Ip,
  RawBodyRequest,
  BadRequestException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';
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
import { Public } from '../auth/decorators/public.decorator';
import { logger as rootLogger } from '../../common/logger';
import { appConfig } from '../../common/app-config';

const log = rootLogger.child({ service: 'BillingController' });

const reconcileActionSchema = z.object({
  action: z.enum(['set_past_due', 'set_unpaid']),
});

@Controller('api/billing')
export class BillingController {
  constructor(
    private readonly billingService: BillingService,
    private readonly webhookService: StripeWebhookService,
    private readonly rateLimiter: WebhookRateLimiter,
  ) {}

  @Post('checkout')
  @UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  async createCheckout(
    @Req() req: AuthenticatedRequest,
    @Body() body: { priceId: string },
  ) {
    if (!appConfig.isStripeConfigured) {
      throw new ServiceUnavailableException({
        error: 'billing_unavailable',
        message: 'Billing features are temporarily unavailable. Please contact your administrator.',
        retryAfter: null,
      });
    }
    if (!body.priceId) throw new AppException({ code: 'VALIDATION_FAILED', message: 'priceId is required', status: HttpStatus.BAD_REQUEST });
    return this.billingService.createCheckoutSession(req.user.orgId, body.priceId);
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
  async getReconciliationStatus(@Param('jobId') jobId: string) {
    const result = this.billingService.getReconciliationStatus(jobId);
    return result ?? {};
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
