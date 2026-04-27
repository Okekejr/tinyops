import { Injectable, BadRequestException } from '@nestjs/common';
import Stripe from 'stripe';
import { getDb, organizations, rules, executions, integrations } from '@tinyops/db';
import { eq, sql, and, desc, gte, isNull } from 'drizzle-orm';
import { PLAN_LIMITS, type PlanType } from '@tinyops/shared';

let stripeInstance: Stripe | null = null;

function getStripe(): Stripe {
  if (!stripeInstance) {
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) throw new Error('STRIPE_SECRET_KEY is required');
    stripeInstance = new Stripe(key);
  }
  return stripeInstance;
}

export { getStripe };

const PRICE_MAP: Record<string, { plan: PlanType }> = {
  [process.env.STRIPE_PRO_MONTHLY_PRICE_ID ?? 'price_pro_monthly']: { plan: 'pro' },
  [process.env.STRIPE_PRO_ANNUAL_PRICE_ID ?? 'price_pro_annual']: { plan: 'pro' },
  [process.env.STRIPE_TEAM_MONTHLY_PRICE_ID ?? 'price_team_monthly']: { plan: 'team' },
  [process.env.STRIPE_TEAM_ANNUAL_PRICE_ID ?? 'price_team_annual']: { plan: 'team' },
  [process.env.STRIPE_BUSINESS_MONTHLY_PRICE_ID ?? 'price_business_monthly']: { plan: 'business' },
  [process.env.STRIPE_BUSINESS_ANNUAL_PRICE_ID ?? 'price_business_annual']: { plan: 'business' },
};

@Injectable()
export class BillingService {
  async createCheckoutSession(orgId: string, priceId: string): Promise<{ url: string }> {
    const stripe = getStripe();
    const db = getDb();

    const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
    if (!org) throw new BadRequestException('Organization not found');

    let customerId = org.stripeCustomerId;
    if (!customerId) {
      const customer = await stripe.customers.create({
        metadata: { orgId },
        name: org.name,
      });
      customerId = customer.id;
      await db.update(organizations).set({ stripeCustomerId: customerId }).where(eq(organizations.id, orgId));
    }

    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      mode: 'subscription',
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: `${process.env.FRONTEND_URL}/settings?tab=billing&status=success`,
      cancel_url: `${process.env.FRONTEND_URL}/settings?tab=billing&status=cancelled`,
      metadata: { orgId },
    });

    return { url: session.url! };
  }

  async createPortalSession(orgId: string): Promise<{ url: string }> {
    const stripe = getStripe();
    const db = getDb();

    const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
    if (!org?.stripeCustomerId) throw new BadRequestException('No billing account found');

    const session = await stripe.billingPortal.sessions.create({
      customer: org.stripeCustomerId,
      return_url: `${process.env.FRONTEND_URL}/settings?tab=billing`,
    });

    return { url: session.url };
  }

  async getUsage(orgId: string) {
    const db = getDb();

    const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
    if (!org) throw new BadRequestException('Organization not found');

    const plan = (org.plan ?? 'free') as PlanType;
    const limits = PLAN_LIMITS[plan];

    const [{ ruleCount }] = await db
      .select({ ruleCount: sql<number>`count(*)::int` })
      .from(rules)
      .where(and(eq(rules.orgId, orgId), isNull(rules.packId)));

    const [{ execToday }] = await db
      .select({ execToday: sql<number>`count(*)::int` })
      .from(executions)
      .where(and(
        eq(executions.orgId, orgId),
        gte(executions.startedAt, sql`date_trunc('day', now())`),
      ));

    const [{ intCount }] = await db
      .select({ intCount: sql<number>`count(*)::int` })
      .from(integrations)
      .where(eq(integrations.orgId, orgId));

    return {
      plan,
      rules: { used: ruleCount, limit: limits.maxRules },
      executionsPerDay: { used: execToday, limit: limits.maxExecutionsPerDay },
      integrations: { used: intCount, limit: limits.integrations },
    };
  }

  async handleCheckoutCompleted(session: Stripe.Checkout.Session) {
    const orgId = session.metadata?.orgId;
    if (!orgId) return;

    const subscriptionId = session.subscription as string;
    const customerId = session.customer as string;

    const lineItems = await getStripe().checkout.sessions.listLineItems(session.id);
    const priceId = lineItems.data[0]?.price?.id;
    const planInfo = priceId ? PRICE_MAP[priceId] : null;
    const newPlan = planInfo?.plan ?? 'pro';

    const db = getDb();
    await db.update(organizations).set({
      plan: newPlan,
      stripeCustomerId: customerId,
      stripeSubscriptionId: subscriptionId,
      updatedAt: new Date(),
    }).where(eq(organizations.id, orgId));
  }

  async handleSubscriptionUpdated(subscription: Stripe.Subscription) {
    const db = getDb();
    const customerId = subscription.customer as string;

    const [org] = await db.select().from(organizations).where(eq(organizations.stripeCustomerId, customerId)).limit(1);
    if (!org) return;

    const priceId = subscription.items.data[0]?.price?.id;
    const planInfo = priceId ? PRICE_MAP[priceId] : null;
    if (planInfo) {
      await db.update(organizations).set({
        plan: planInfo.plan,
        updatedAt: new Date(),
      }).where(eq(organizations.id, org.id));
    }
  }

  async handleSubscriptionDeleted(subscription: Stripe.Subscription) {
    const db = getDb();
    const customerId = subscription.customer as string;

    const [org] = await db.select().from(organizations).where(eq(organizations.stripeCustomerId, customerId)).limit(1);
    if (!org) return;

    await db.update(organizations).set({
      plan: 'free',
      stripeSubscriptionId: null,
      updatedAt: new Date(),
    }).where(eq(organizations.id, org.id));

    const maxRules = PLAN_LIMITS.free.maxRules;
    const orgRules = await db.select().from(rules)
      .where(and(eq(rules.orgId, org.id), sql`${rules.mode} != 'disabled'`))
      .orderBy(desc(rules.createdAt));

    if (orgRules.length > maxRules) {
      const toDisable = orgRules.slice(maxRules);
      for (const rule of toDisable) {
        await db.update(rules).set({ mode: 'disabled', enabled: false, updatedAt: new Date() }).where(eq(rules.id, rule.id));
      }
    }
  }

  async handlePaymentFailed(invoice: Stripe.Invoice) {
    const customerId = invoice.customer as string;
    const db = getDb();

    const [org] = await db.select().from(organizations).where(eq(organizations.stripeCustomerId, customerId)).limit(1);
    if (!org) return;

    console.warn(`Payment failed for org ${org.id} (${org.name}), attempt ${invoice.attempt_count}`);
  }
}
