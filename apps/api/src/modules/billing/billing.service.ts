import { Injectable, HttpStatus, type OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import Stripe from 'stripe';
import { getDb, organizations, rules, executions, integrations, users, orgMembers } from '@tinyops/db';
import { eq, sql, and, desc, gte, isNull, inArray } from 'drizzle-orm';
import { PLAN_LIMITS, PLAN_PRICING, type PlanType } from '@tinyops/shared';
import { Queue } from 'bullmq';
import { logger as rootLogger } from '../../common/logger';
import { AppException } from '../../common/app-exception';
import { NotificationsService } from '../notifications/notifications.service';
import { RecipientResolver } from '../notifications/recipient-resolver';
import { appConfig } from '../../common/app-config';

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

function buildPriceMap(): Record<string, { plan: PlanType }> {
  const entries: Array<[string | undefined, PlanType]> = [
    [process.env.STRIPE_PRO_MONTHLY_PRICE_ID, 'pro'],
    [process.env.STRIPE_PRO_ANNUAL_PRICE_ID, 'pro'],
    [process.env.STRIPE_TEAM_MONTHLY_PRICE_ID, 'team'],
    [process.env.STRIPE_TEAM_ANNUAL_PRICE_ID, 'team'],
    [process.env.STRIPE_BUSINESS_MONTHLY_PRICE_ID, 'business'],
    [process.env.STRIPE_BUSINESS_ANNUAL_PRICE_ID, 'business'],
  ];
  const map: Record<string, { plan: PlanType }> = {};
  for (const [priceId, plan] of entries) {
    if (priceId) map[priceId] = { plan };
  }
  return map;
}

const PRICE_MAP = buildPriceMap();

export function isStripeConfigured(): boolean {
  return !!process.env.STRIPE_SECRET_KEY && Object.keys(PRICE_MAP).length > 0;
}

@Injectable()
export class BillingService implements OnModuleInit {
  constructor(
    @InjectQueue('payment-failure-emails') private readonly paymentFailureQueue: Queue,
    private readonly notificationsService: NotificationsService,
    private readonly recipientResolver: RecipientResolver,
  ) {}

  onModuleInit() {
    const configured = Object.keys(PRICE_MAP).length;
    if (configured === 0) {
      log.warn('No Stripe price IDs configured — billing checkout will not work');
    } else if (configured < 6) {
      log.warn({ configured }, 'Only %d of 6 Stripe price IDs configured', configured);
    }
  }

  async createCheckoutSession(orgId: string, priceId: string): Promise<{ url: string }> {
    const stripe = getStripe();
    const db = getDb();

    const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
    if (!org) throw new AppException({ code: 'NOT_FOUND', message: 'Organization not found', status: HttpStatus.NOT_FOUND, recoverable: false });

    if (!PRICE_MAP[priceId]) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'Invalid price ID', status: HttpStatus.BAD_REQUEST });
    }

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
      success_url: `${appConfig.frontendUrl}/settings?tab=billing&status=success`,
      cancel_url: `${appConfig.frontendUrl}/settings?tab=billing&status=cancelled`,
      metadata: { orgId },
      allow_promotion_codes: true,
    });

    if (!session.url) throw new AppException({ code: 'SERVICE_UNAVAILABLE', message: 'Stripe did not return a checkout URL', status: HttpStatus.BAD_GATEWAY });
    return { url: session.url };
  }

  async createPortalSession(orgId: string): Promise<{ url: string }> {
    const stripe = getStripe();
    const db = getDb();

    const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
    if (!org?.stripeCustomerId) throw new AppException({ code: 'NOT_FOUND', message: 'No billing account found', status: HttpStatus.NOT_FOUND, recoverable: false });

    const session = await stripe.billingPortal.sessions.create({
      customer: org.stripeCustomerId,
      return_url: `${appConfig.frontendUrl}/settings?tab=billing`,
    });

    return { url: session.url };
  }

  async updateCustomerEmail(orgId: string, newEmail: string): Promise<void> {
    if (!isStripeConfigured()) return;
    const db = getDb();
    const [org] = await db
      .select({ stripeCustomerId: organizations.stripeCustomerId })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    if (!org?.stripeCustomerId) return;
    try {
      const stripe = getStripe();
      await stripe.customers.update(org.stripeCustomerId, { email: newEmail });
    } catch (err) {
      log.warn({ err, orgId }, 'Failed to update Stripe customer email — non-blocking');
    }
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
      stripeConfigured: isStripeConfigured(),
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
    if (!planInfo) {
      log.warn({ priceId, orgId, sessionId: session.id }, 'Stripe price ID not found in PRICE_MAP — cannot determine plan');
      return;
    }
    const newPlan = planInfo.plan;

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
    } else if (priceId) {
      log.warn({ priceId, customerId }, 'Stripe price ID not found in PRICE_MAP — skipping plan update');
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
      const now = new Date();

      const byMode = new Map<string, string[]>();
      for (const rule of toDisable) {
        const ids = byMode.get(rule.mode) ?? [];
        ids.push(rule.id);
        byMode.set(rule.mode, ids);
      }

      for (const [mode, ids] of byMode) {
        await db
          .update(rules)
          .set({
            previousMode: mode,
            mode: 'disabled',
            enabled: false,
            disabledByDowngrade: true,
            updatedAt: now,
          })
          .where(inArray(rules.id, ids));
      }
    }

    if (org.deletionStatus === 'pending_deletion') {
      log.info({ orgId: org.id }, 'Skipping downgrade notification — org is pending deletion');
    } else {
      await this.sendDowngradeNotification(org, disabledCount);
    }
  }

  async cancelSubscription(orgId: string): Promise<void> {
    const stripe = getStripe();
    const db = getDb();
    const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
    if (!org?.stripeSubscriptionId) return;

    await stripe.subscriptions.cancel(org.stripeSubscriptionId, {
      invoice_now: true,
    });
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
      try {
        await this.paymentFailureQueue.add(
          'day3',
          { orgId: org.id, emailType: 'day3' },
          { delay: 3 * 86400000, removeOnComplete: { count: 10 }, removeOnFail: { count: 5 }, jobId: `${org.id}-day3` },
        );
        await this.paymentFailureQueue.add(
          'day7',
          { orgId: org.id, emailType: 'day7' },
          { delay: 7 * 86400000, removeOnComplete: { count: 10 }, removeOnFail: { count: 5 }, jobId: `${org.id}-day7` },
        );
        await this.paymentFailureQueue.add(
          'day12',
          { orgId: org.id, emailType: 'day12' },
          { delay: 12 * 86400000, removeOnComplete: { count: 10 }, removeOnFail: { count: 5 }, jobId: `${org.id}-day12` },
        );
      } catch (error) {
        log.warn({ error: String(error) }, 'Failed to schedule billing reminder emails');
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

    if (disabledRules.length === 0) return;

    const now = new Date();
    const byPreviousMode = new Map<string, string[]>();
    for (const rule of disabledRules) {
      const mode = rule.previousMode ?? 'live';
      const ids = byPreviousMode.get(mode) ?? [];
      ids.push(rule.id);
      byPreviousMode.set(mode, ids);
    }

    for (const [mode, ids] of byPreviousMode) {
      await db
        .update(rules)
        .set({
          mode,
          enabled: true,
          disabledByDowngrade: false,
          previousMode: null,
          updatedAt: now,
        })
        .where(inArray(rules.id, ids));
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

    const planName = org.plan.charAt(0).toUpperCase() + org.plan.slice(1);

    await this.notificationsService.notify({
      orgId: org.id,
      category: 'billing',
      title: "Payment didn't go through",
      body: `Your ${planName} payment couldn't be processed.`,
      actionUrl: `${appConfig.frontendUrl}/settings?tab=billing`,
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
        amount: `$${PLAN_PRICING[org.plan] ?? 19}`,
        retryDate: new Date(Date.now() + 3 * 86400000).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }),
        appUrl: appConfig.frontendUrl,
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

    const planName = org.plan.charAt(0).toUpperCase() + org.plan.slice(1);

    await this.notificationsService.notify({
      orgId: org.id,
      category: 'billing',
      title: 'Plan downgraded to Free',
      body: `Your ${planName} plan has been downgraded.`,
      actionUrl: `${appConfig.frontendUrl}/settings?tab=billing`,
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
        appUrl: appConfig.frontendUrl,
      },
    });
  }
}
