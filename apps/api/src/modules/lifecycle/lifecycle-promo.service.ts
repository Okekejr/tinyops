import { Injectable, OnModuleInit } from '@nestjs/common';
import Stripe from 'stripe';
import { appConfig } from '../../common/app-config';
import { logger } from '../../common/logger';

@Injectable()
export class LifecyclePromoService implements OnModuleInit {
  private stripe: Stripe | null = null;
  private couponId: string | null = null;

  constructor() {
    if (appConfig.stripeSecretKey) {
      this.stripe = new Stripe(appConfig.stripeSecretKey);
    }
  }

  async onModuleInit() {
    if (!this.stripe) {
      logger.warn('Stripe not configured — lifecycle promo codes disabled');
      return;
    }
    await this.ensureCouponExists();
  }

  private async ensureCouponExists(): Promise<void> {
    if (!this.stripe) return;
    try {
      const coupons = await this.stripe.coupons.list({ limit: 100 });
      const existing = coupons.data.find((c) => c.metadata?.source === 'lifecycle_sequence');
      if (existing) {
        this.couponId = existing.id;
        return;
      }

      const coupon = await this.stripe.coupons.create({
        percent_off: 20,
        duration: 'repeating',
        duration_in_months: 3,
        name: 'Early adopter - 20% off 3 months',
        metadata: { source: 'lifecycle_sequence' },
      });
      this.couponId = coupon.id;
      logger.info({ couponId: coupon.id }, 'Lifecycle coupon created');
    } catch (error) {
      logger.error({ error: String(error) }, 'Failed to ensure lifecycle coupon exists');
    }
  }

  async createPromoCode(orgId: string): Promise<{ code: string; expiresAt: Date } | null> {
    if (!this.stripe) return null;
    if (!this.couponId) {
      await this.ensureCouponExists();
      if (!this.couponId) return null;
    }

    try {
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      const promoCode = await this.stripe.promotionCodes.create({
        coupon: this.couponId,
        max_redemptions: 1,
        expires_at: Math.floor(expiresAt.getTime() / 1000),
        metadata: { orgId, source: 'lifecycle_email' },
      });

      return { code: promoCode.code, expiresAt };
    } catch (error) {
      logger.error({ error: String(error), orgId }, 'Failed to create lifecycle promo code');
      return null;
    }
  }
}
