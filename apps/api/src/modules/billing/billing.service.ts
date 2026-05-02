import { Injectable, HttpStatus } from '@nestjs/common';
import Stripe from 'stripe';
import { getDb, organizations, rules, executions, integrations, users, orgMembers } from '@tinyops/db';
import { eq, sql, and, desc, gte, isNull } from 'drizzle-orm';
import { PLAN_LIMITS, type PlanType } from '@tinyops/shared';
import { Queue } from 'bullmq';
import { logger as rootLogger } from '../../common/logger';
import { AppException } from '../../common/app-exception';
import { NotificationsService } from '../notifications/notifications.service';
import { RecipientResolver } from '../notifications/recipient-resolver';

const log = rootLogger.child({ service: 'BillingService' });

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
  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly recipientResolver: RecipientResolver,
  ) {}

  async createCheckoutSession(orgId: string, priceId: string): Promise<{ url: string }> {
    const stripe = getStripe();
    const db = getDb();

    const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
    if (!org) throw new AppException({ code: 'NOT_FOUND', message: 'Organization not found', status: HttpStatus.NOT_FOUND, recoverable: false });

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
    if (!org?.stripeCustomerId) throw new AppException({ code: 'NOT_FOUND', message: 'No billing account found', status: HttpStatus.NOT_FOUND, recoverable: false });

    const session = await stripe.billingPortal.sessions.create({
      customer: org.stripeCustomerId,
      return_url: `${process.env.FRONTEND_URL}/settings?tab=billing`,
    });

    return { url: session.url };
  }

  async getUsage(orgId: string) {
    const db = getDb();

    const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
    if (!org) throw new AppException({ code: 'NOT_FOUND', message: 'Organization not found', status: HttpStatus.NOT_FOUND, recoverable: false });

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

    const [{ memberCount }] = await db
      .select({ memberCount: sql<number>`count(*)::int` })
      .from(orgMembers)
      .where(eq(orgMembers.orgId, orgId));

    return {
      plan,
      rules: { used: ruleCount, limit: limits.maxRules },
      executionsPerDay: { used: execToday, limit: limits.maxExecutionsPerDay },
      integrations: { used: intCount, limit: limits.integrations },
      teamMembers: { used: memberCount, limit: limits.maxTeamMembers },
    };
  }

  // ── Billing Status (Phase 4) ────────────────────────────────────────

  async getBillingStatus(orgId: string, userId: string) {
    const db = getDb();

    const [org] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    if (!org) throw new AppException({ code: 'NOT_FOUND', message: 'Organization not found', status: HttpStatus.NOT_FOUND, recoverable: false });

    const [member] = await db
      .select({ role: orgMembers.role })
      .from(orgMembers)
      .where(and(eq(orgMembers.orgId, orgId), eq(orgMembers.userId, userId)))
      .limit(1);

    const isOwner = org.ownerId === userId;
    const isAdmin = member?.role === 'admin';
    const isBillingManager = isOwner || isAdmin;

    const usage = await this.getUsage(orgId);

    return {
      orgId,
      plan: (org.plan ?? 'free') as PlanType,
      paymentStatus: (org.paymentStatus ?? 'active') as string,
      paymentFailedAt: org.paymentFailedAt?.toISOString() ?? null,
      paymentFailAttempts: org.paymentFailAttempts ?? 0,
      downgradeNotifiedAt: org.downgradeNotifiedAt?.toISOString() ?? null,
      isBillingManager,
      hasStripeCustomer: !!org.stripeCustomerId,
      hasActiveSubscription: !!org.stripeSubscriptionId,
      usage,
    };
  }

  async markDowngradeNotified(orgId: string) {
    const db = getDb();
    await db
      .update(organizations)
      .set({ downgradeNotifiedAt: new Date(), updatedAt: new Date() })
      .where(eq(organizations.id, orgId));
  }

  // ── Webhook handlers ────────────────────────────────────────────────

  async handleCheckoutCompleted(session: Stripe.Checkout.Session) {
    const orgId = session.metadata?.orgId;
    if (!orgId) return;

    const subscriptionId = typeof session.subscription === 'string'
      ? session.subscription
      : session.subscription?.id;
    const customerId = typeof session.customer === 'string'
      ? session.customer
      : session.customer?.id;
    if (!subscriptionId || !customerId) return;

    const lineItems = await getStripe().checkout.sessions.listLineItems(session.id);
    const priceId = lineItems.data[0]?.price?.id;
    const planInfo = priceId ? PRICE_MAP[priceId] : null;
    const newPlan = planInfo?.plan ?? 'pro';

    const db = getDb();
    await db.update(organizations).set({
      plan: newPlan,
      stripeCustomerId: customerId,
      stripeSubscriptionId: subscriptionId,
      paymentStatus: 'active',
      paymentFailedAt: null,
      paymentFailAttempts: 0,
      downgradeNotifiedAt: null,
      updatedAt: new Date(),
    }).where(eq(organizations.id, orgId));

    await this.reEnableDowngradeDisabledRules(orgId);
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

    if (org.paymentStatus !== 'active' && subscription.status === 'active') {
      await this.reEnableDowngradeDisabledRules(org.id);

      await db
        .update(organizations)
        .set({
          paymentStatus: 'active',
          paymentFailedAt: null,
          paymentFailAttempts: 0,
          downgradeNotifiedAt: null,
          updatedAt: new Date(),
        })
        .where(eq(organizations.id, org.id));
    }
  }

  async handleSubscriptionDeleted(subscription: Stripe.Subscription) {
    const db = getDb();
    const customerId = subscription.customer as string;

    const [org] = await db.select().from(organizations).where(eq(organizations.stripeCustomerId, customerId)).limit(1);
    if (!org) return;

    await db.update(organizations).set({
      plan: 'free',
      paymentStatus: 'unpaid',
      stripeSubscriptionId: null,
      updatedAt: new Date(),
    }).where(eq(organizations.id, org.id));

    const maxRules = PLAN_LIMITS.free.maxRules;
    const orgRules = await db.select().from(rules)
      .where(and(eq(rules.orgId, org.id), sql`${rules.mode} != 'disabled'`))
      .orderBy(desc(rules.createdAt));

    const disabledCount = orgRules.length > maxRules ? orgRules.length - maxRules : 0;

    if (orgRules.length > maxRules) {
      const toDisable = orgRules.slice(maxRules);
      for (const rule of toDisable) {
        await db
          .update(rules)
          .set({
            previousMode: rule.mode,
            mode: 'disabled',
            enabled: false,
            disabledByDowngrade: true,
            updatedAt: new Date(),
          })
          .where(eq(rules.id, rule.id));
      }
    }

    // org reflects pre-update plan name for the email (intentional)
    await this.sendDowngradeNotification(org, disabledCount);
  }

  async handlePaymentFailed(invoice: Stripe.Invoice) {
    if (!invoice.customer) return;
    const customerId = typeof invoice.customer === 'string'
      ? invoice.customer
      : invoice.customer.id;
    const db = getDb();

    const [org] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.stripeCustomerId, customerId))
      .limit(1);
    if (!org) return;

    if (org.plan === 'free') return;
    if (org.paymentStatus === 'unpaid') return;

    const isFirstFailure = org.paymentStatus === 'active';
    const attemptCount = (org.paymentFailAttempts ?? 0) + 1;

    await db
      .update(organizations)
      .set({
        paymentStatus: 'past_due',
        paymentFailedAt: isFirstFailure ? new Date() : org.paymentFailedAt,
        paymentFailAttempts: attemptCount,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, org.id));

    await this.sendPaymentFailureNotification(org, attemptCount);

    if (isFirstFailure) {
      let connection: import('ioredis').default | undefined;
      let queue: Queue | undefined;
      try {
        const IORedis = (await import('ioredis')).default;
        connection = new IORedis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
          maxRetriesPerRequest: null,
        });
        queue = new Queue('payment-failure-emails', { connection });
        await queue.add('day3', { orgId: org.id, emailType: 'day3' }, { delay: 3 * 86400000 });
        await queue.add('day7', { orgId: org.id, emailType: 'day7' }, { delay: 7 * 86400000 });
        await queue.add('day12', { orgId: org.id, emailType: 'day12' }, { delay: 12 * 86400000 });
      } catch (error) {
        log.warn({ error: String(error) }, 'Failed to schedule billing reminder emails');
      } finally {
        await queue?.close().catch((error) => log.warn({ error: String(error) }, 'Failed to close billing email queue'));
        await connection?.quit().catch((error) => log.warn({ error: String(error) }, 'Failed to close billing Redis connection'));
      }
    }
  }

  async handlePaymentSucceeded(invoice: Stripe.Invoice) {
    if (!invoice.customer) return;
    const customerId = typeof invoice.customer === 'string'
      ? invoice.customer
      : invoice.customer.id;
    const db = getDb();

    const [org] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.stripeCustomerId, customerId))
      .limit(1);
    if (!org) return;

    if (org.paymentStatus === 'active') return;
    if (!org.stripeSubscriptionId) return;

    if (org.paymentStatus === 'unpaid') {
      await this.reEnableDowngradeDisabledRules(org.id);
    }

    await db
      .update(organizations)
      .set({
        paymentStatus: 'active',
        paymentFailedAt: null,
        paymentFailAttempts: 0,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, org.id));
  }

  // ── Rule re-enablement helper ───────────────────────────────────────

  private async reEnableDowngradeDisabledRules(orgId: string) {
    const db = getDb();
    const disabledRules = await db
      .select({ id: rules.id, previousMode: rules.previousMode })
      .from(rules)
      .where(and(eq(rules.orgId, orgId), eq(rules.disabledByDowngrade, true)));

    for (const rule of disabledRules) {
      await db
        .update(rules)
        .set({
          mode: rule.previousMode ?? 'live',
          enabled: true,
          disabledByDowngrade: false,
          previousMode: null,
          updatedAt: new Date(),
        })
        .where(eq(rules.id, rule.id));
    }
  }

  // ── Email helpers ───────────────────────────────────────────────────

  private async sendPaymentFailureNotification(
    org: { id: string; name: string; ownerId: string; plan: string },
    attemptCount: number,
  ) {
    if (attemptCount !== 1) return;

    const db = getDb();
    const [owner] = await db
      .select({ email: users.email, name: users.name })
      .from(users)
      .where(eq(users.id, org.ownerId));
    if (!owner?.email) return;

    const frontendUrl = process.env.FRONTEND_URL ?? 'https://tinyops.cc';
    const planName = org.plan.charAt(0).toUpperCase() + org.plan.slice(1);

    await this.notificationsService.notify({
      orgId: org.id,
      category: 'billing',
      title: "Payment didn't go through",
      body: `Your ${planName} payment couldn't be processed.`,
      actionUrl: `${frontendUrl}/settings?tab=billing`,
      resourceType: 'billing',
      resourceId: org.id,
      severity: 'warning',
      recipients: await this.recipientResolver.resolve(org.id, 'billing'),
      emailTemplateId: 'payment-failed',
      emailSubject: "Payment issue — we'll retry automatically",
      emailData: {
        severity: 'first',
        firstName: owner.name ?? 'there',
        planName,
        amount: '$19',
        retryDate: new Date(Date.now() + 3 * 86400000).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }),
        appUrl: frontendUrl,
      },
    });
  }

  private async sendDowngradeNotification(
    org: { id: string; name: string; ownerId: string; plan: string },
    disabledRuleCount: number,
  ) {
    const db = getDb();
    const [owner] = await db
      .select({ email: users.email, name: users.name })
      .from(users)
      .where(eq(users.id, org.ownerId));
    if (!owner?.email) return;

    const frontendUrl = process.env.FRONTEND_URL ?? 'https://tinyops.cc';
    const planName = org.plan.charAt(0).toUpperCase() + org.plan.slice(1);

    await this.notificationsService.notify({
      orgId: org.id,
      category: 'billing',
      title: 'Plan downgraded to Free',
      body: `Your ${planName} plan has been downgraded.`,
      actionUrl: `${frontendUrl}/settings?tab=billing`,
      resourceType: 'billing',
      resourceId: org.id,
      severity: 'danger',
      recipients: await this.recipientResolver.resolve(org.id, 'billing'),
      emailTemplateId: 'plan-change',
      emailSubject: 'Your TinyOps plan has been changed to Free',
      emailData: {
        direction: 'downgrade',
        firstName: owner.name ?? 'there',
        oldPlan: planName,
        newPlan: 'Free',
        effectiveDate: new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }),
        newAmount: '$0',
        featuresChanged: [
          `Rules limited to ${PLAN_LIMITS.free.maxRules} active (${disabledRuleCount} paused)`,
          `Executions limited to ${PLAN_LIMITS.free.maxExecutionsPerDay}/day`,
          `Protected repos limited to ${PLAN_LIMITS.free.maxProtectedRepos}`,
        ],
        appUrl: frontendUrl,
      },
    });
  }
}
