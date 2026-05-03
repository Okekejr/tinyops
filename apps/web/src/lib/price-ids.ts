import type { PlanType } from '@tinyops/shared';

export type BillingPeriod = 'monthly' | 'annual';

const PRICE_IDS: Record<Exclude<PlanType, 'free'>, Record<BillingPeriod, string | undefined>> = {
  pro: {
    monthly: process.env.NEXT_PUBLIC_STRIPE_PRO_MONTHLY_PRICE_ID,
    annual: process.env.NEXT_PUBLIC_STRIPE_PRO_ANNUAL_PRICE_ID,
  },
  team: {
    monthly: process.env.NEXT_PUBLIC_STRIPE_TEAM_MONTHLY_PRICE_ID,
    annual: process.env.NEXT_PUBLIC_STRIPE_TEAM_ANNUAL_PRICE_ID,
  },
  business: {
    monthly: process.env.NEXT_PUBLIC_STRIPE_BUSINESS_MONTHLY_PRICE_ID,
    annual: process.env.NEXT_PUBLIC_STRIPE_BUSINESS_ANNUAL_PRICE_ID,
  },
};

export function getPriceId(plan: Exclude<PlanType, 'free'>, period: BillingPeriod): string | undefined {
  return PRICE_IDS[plan]?.[period];
}

export function hasAnyPriceId(): boolean {
  return Object.values(PRICE_IDS).some(p => p.monthly || p.annual);
}
