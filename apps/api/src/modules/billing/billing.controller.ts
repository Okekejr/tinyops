import {
  Controller,
  Get,
  Post,
  Body,
  Req,
  UseGuards,
  Headers,
  RawBodyRequest,
  BadRequestException,
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { BillingService } from './billing.service';
import { StripeWebhookService } from './stripe-webhook.service';

@Controller('api/billing')
export class BillingController {
  constructor(
    private readonly billingService: BillingService,
    private readonly webhookService: StripeWebhookService,
  ) {}

  @Post('checkout')
  @UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  async createCheckout(
    @Req() req: AuthenticatedRequest,
    @Body() body: { priceId: string },
  ) {
    if (!body.priceId) throw new BadRequestException('priceId is required');
    return this.billingService.createCheckoutSession(req.user.orgId, body.priceId);
  }

  @Post('portal')
  @UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  async createPortal(@Req() req: AuthenticatedRequest) {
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

  @Post('webhooks/stripe')
  async handleWebhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('stripe-signature') signature: string,
  ) {
    if (!signature) throw new BadRequestException('Missing stripe-signature header');

    const rawBody = req.rawBody;
    if (!rawBody) throw new BadRequestException('Missing raw body');

    const event = this.webhookService.verifyAndConstruct(rawBody, signature);
    return this.webhookService.handleEvent(event);
  }
}
