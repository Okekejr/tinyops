import { Injectable, Inject, HttpStatus, type OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type IORedis from 'ioredis';
import Stripe from 'stripe';
import { getDb, organizations, rules, executions, integrations, users, orgMembers, billingEvents } from '@tinyops/db';
import { eq, sql, and, desc, gte, isNull, isNotNull, inArray, lt } from 'drizzle-orm';
import * as crypto from 'crypto';
import { PLAN_LIMITS, PLAN_PRICING, RULE_MODES, getPlanPrice, TIME_MS, DUNNING_SCHEDULE, type PlanType } from '@tinyops/shared';
import { Queue } from 'bullmq';
import { LAST_PROCESSED_KEY_PREFIX } from './billing.constants';
import { logger as rootLogger } from '../../common/logger';
import { AppException } from '../../common/app-exception';
import { NotificationsService } from '../notifications/notifications.service';
import { RecipientResolver } from '../notifications/recipient-resolver';
import { SystemEventListener } from '../notifications/system-event.listener';
import { RulesService } from '../rules/rules.service';
import { appConfig } from '../../common/app-config';
import { QUEUE_NAMES } from '../../common/queue-config';

const log = rootLogger.child({ service: 'BillingService' });

const ORG_BILLING_COLUMNS = {
  id: organizations.id,
  name: organizations.name,
  plan: organizations.plan,
  stripeCustomerId: organizations.stripeCustomerId,
  stripeSubscriptionId: organizations.stripeSubscriptionId,
  ownerId: organizations.ownerId,
  paymentStatus: organizations.paymentStatus,
  deletionStatus: organizations.deletionStatus,
} as const;

let stripeInstance: Stripe | null = null;

function getStripe(): Stripe {
  if (!stripeInstance) {
    const key = appConfig.stripeSecretKey;
    if (!key) throw new Error('STRIPE_SECRET_KEY is required');
    stripeInstance = new Stripe(key);
  }
  return stripeInstance;
}

export { getStripe };

function buildPriceMap(): Record<string, { plan: PlanType }> {
  const entries: Array<[string | undefined, PlanType]> = [
    [appConfig.stripeProMonthlyPriceId, 'pro'],
    [appConfig.stripeProAnnualPriceId, 'pro'],
    [appConfig.stripeTeamMonthlyPriceId, 'team'],
    [appConfig.stripeTeamAnnualPriceId, 'team'],
    [appConfig.stripeBusinessMonthlyPriceId, 'business'],
    [appConfig.stripeBusinessAnnualPriceId, 'business'],
  ];
  const map: Record<string, { plan: PlanType }> = {};
  for (const [priceId, plan] of entries) {
    if (priceId) map[priceId] = { plan };
  }
  return map;
}

const PRICE_MAP = buildPriceMap();

export function isStripeConfigured(): boolean {
  return !!appConfig.stripeSecretKey && Object.keys(PRICE_MAP).length > 0;
}

@Injectable()
export class BillingService implements OnModuleInit {
  constructor(
    @Inject('REDIS') private readonly redis: IORedis | null,
    @InjectQueue(QUEUE_NAMES.PAYMENT_FAILURE_EMAILS) private readonly paymentFailureQueue: Queue,
    private readonly eventEmitter: EventEmitter2,
    private readonly notificationsService: NotificationsService,
    private readonly recipientResolver: RecipientResolver,
    private readonly systemEventListener: SystemEventListener,
    private readonly rulesService: RulesService,
  ) {}

  onModuleInit() {
    const configured = Object.keys(PRICE_MAP).length;
    if (configured === 0) {
      log.warn('No Stripe price IDs configured — billing checkout will not work');
    } else if (configured < 6) {
      log.warn({ configured }, 'Only %d of 6 Stripe price IDs configured', configured);
    }
  }

  async createCheckoutSession(
    orgId: string,
    priceId: string,
    options?: { successUrl?: string; withTrial?: boolean },
  ): Promise<{ url: string }> {
    const stripe = getStripe();
    const db = getDb();

    const [org] = await db.select(ORG_BILLING_COLUMNS).from(organizations).where(eq(organizations.id, orgId)).limit(1);
    if (!org) throw new AppException({ code: 'NOT_FOUND', message: 'Organization not found', status: HttpStatus.NOT_FOUND, recoverable: false });

    if (!PRICE_MAP[priceId]) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'Invalid price ID', status: HttpStatus.BAD_REQUEST });
    }

    let trialDays: number | undefined;
    if (options?.withTrial) {
      if (this.redis) {
        const lockKey = `trial:start:${orgId}`;
        const acquired = await this.redis.set(lockKey, '1', 'EX', 30, 'NX');
        if (!acquired) {
          throw new AppException({
            code: 'CONFLICT',
            message: 'Please wait a moment before trying again.',
            status: HttpStatus.CONFLICT,
          });
        }
      } else {
        log.warn({ orgId }, 'Redis unavailable — trial lock skipped, relying on DB check');
      }

      const hasUsedTrial = await this.hasOrgUsedTrial(orgId);
      if (!hasUsedTrial) {
        trialDays = 14;
      }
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

    const resolvedSuccessUrl = options?.successUrl
      ? `${appConfig.frontendUrl}${options.successUrl}`
      : `${appConfig.frontendUrl}/settings?tab=billing&status=success`;

    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      mode: 'subscription',
      line_items: [{ price: priceId, quantity: 1 }],
      payment_method_collection: trialDays ? 'if_required' : 'always',
      subscription_data: {
        metadata: { orgId },
        ...(trialDays ? { trial_period_days: trialDays } : {}),
      },
      success_url: resolvedSuccessUrl,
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

    const [org] = await db.select(ORG_BILLING_COLUMNS).from(organizations).where(eq(organizations.id, orgId)).limit(1);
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

    const [org] = await db.select(ORG_BILLING_COLUMNS).from(organizations).where(eq(organizations.id, orgId)).limit(1);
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

  async resolveOrgIdByCustomerId(customerId: string): Promise<string | null> {
    const db = getDb();
    const [org] = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.stripeCustomerId, customerId))
      .limit(1);
    return org?.id ?? null;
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

    let billingInterval: 'month' | 'year' | null = null;
    if (org.stripeSubscriptionId) {
      try {
        const stripe = getStripe();
        const sub = await stripe.subscriptions.retrieve(org.stripeSubscriptionId);
        billingInterval = (sub.items.data[0]?.plan?.interval as 'month' | 'year') ?? null;
      } catch {
        // Non-blocking — default threshold applies
      }
    }

    let rulesRestored: { restoredCount: number; byMode: Record<string, number>; schedulerFailures?: Array<{ id: string; name: string }>; restoredAt?: string } | null = null;
    if (this.redis) {
      const cached = await this.redis.get(`rules-restored:${orgId}`).catch(() => null);
      if (cached) {
        try {
          rulesRestored = JSON.parse(cached);
        } catch (err) {
          log.error({ err, orgId, key: `rules-restored:${orgId}` }, 'Corrupted JSON in Redis cache — deleting key');
          await this.redis.del(`rules-restored:${orgId}`).catch(() => void 0);
        }
      }
    }

    let firstExecutionSinceRestore: { ruleName: string } | null = null;
    if (rulesRestored?.restoredAt) {
      const restoredTime = new Date(rulesRestored.restoredAt);
      const ageMs = Date.now() - restoredTime.getTime();
      if (ageMs < 10 * 60 * 1000 && this.redis) {
        const cachedExec = await this.redis.get(`restore-first-exec:${orgId}`).catch(() => null);
        if (cachedExec) {
          try {
            firstExecutionSinceRestore = JSON.parse(cachedExec);
          } catch (err) {
            log.error({ err, orgId, key: `restore-first-exec:${orgId}` }, 'Corrupted JSON in Redis cache — deleting key');
            await this.redis.del(`restore-first-exec:${orgId}`).catch(() => void 0);
          }
        } if (!firstExecutionSinceRestore) {
          const [exec] = await db
            .select({ ruleName: rules.name })
            .from(executions)
            .innerJoin(rules, eq(executions.ruleId, rules.id))
            .where(and(
              eq(executions.orgId, orgId),
              eq(executions.status, 'success'),
              gte(executions.startedAt, restoredTime),
            ))
            .orderBy(executions.startedAt)
            .limit(1);
          firstExecutionSinceRestore = exec ?? null;
          if (firstExecutionSinceRestore) {
            await this.redis.set(`restore-first-exec:${orgId}`, JSON.stringify(firstExecutionSinceRestore), 'EX', 600).catch((e) => log.debug({ error: String(e) }, 'Redis set best-effort'));
          }
        }
      }
    }

    const showTimeline = org.paymentStatus !== 'active' || !!org.rulesRestorationFailedAt;
    let recoveryTimeline: {
      paymentFailedAt: string | null;
      paymentRecoveredAt: string | null;
      rulesRestoringAt: string | null;
      rulesRestoredAt: string | null;
      failedAt: string | null;
    } | null = null;

    if (showTimeline) {
      let paymentRecoveredAt: string | null = null;
      if (org.paymentStatus === 'active' && org.paymentFailedAt) {
        const [recoveryEvent] = await db.select({ createdAt: billingEvents.createdAt })
          .from(billingEvents)
          .where(and(
            eq(billingEvents.orgId, orgId),
            eq(billingEvents.eventType, 'payment.succeeded'),
          ))
          .orderBy(desc(billingEvents.createdAt))
          .limit(1);
        paymentRecoveredAt = recoveryEvent?.createdAt?.toISOString() ?? null;
      }

      recoveryTimeline = {
        paymentFailedAt: org.paymentFailedAt?.toISOString() ?? null,
        paymentRecoveredAt,
        rulesRestoringAt: org.paymentStatus === 'active' && !org.rulesRestorationFailedAt && !rulesRestored ? new Date().toISOString() : null,
        rulesRestoredAt: rulesRestored ? new Date().toISOString() : null,
        failedAt: org.rulesRestorationFailedAt?.toISOString() ?? null,
      };
    }

    const trialEligible = org.plan === 'free' ? !(await this.hasOrgUsedTrial(orgId)) : false;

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
      billingInterval,
      usage,
      trialEligible,
      trialEndsAt: org.trialEndsAt?.toISOString() ?? null,
      rulesRestored,
      firstExecutionSinceRestore,
      rulesRestorationFailedAt: org.rulesRestorationFailedAt?.toISOString() ?? null,
      recoveryTimeline,
    };
  }

  async markDowngradeNotified(orgId: string) {
    const db = getDb();
    await db
      .update(organizations)
      .set({ downgradeNotifiedAt: new Date(), updatedAt: new Date() })
      .where(eq(organizations.id, orgId));
  }

  async retryRuleRestoration(orgId: string, actorId: string): Promise<{ restoredCount: number; byMode: Record<string, number>; schedulerFailures: Array<{ id: string; name: string }> }> {
    const db = getDb();
    const [org] = await db.select({ paymentStatus: organizations.paymentStatus, plan: organizations.plan })
      .from(organizations).where(eq(organizations.id, orgId)).limit(1);

    if (!org || org.paymentStatus !== 'active' || org.plan === 'free') {
      throw new AppException({ code: 'CONFLICT', message: 'Can only restore rules when plan is active and paid', status: HttpStatus.BAD_REQUEST, recoverable: false });
    }

    const result = await this.reEnableDowngradeDisabledRules(orgId);
    if (result.restoredCount > 0 && this.redis) {
      await this.redis.set(`rules-restored:${orgId}`, JSON.stringify({ ...result, restoredAt: new Date().toISOString() }), 'EX', 600).catch((e) => log.error({ error: String(e), orgId }, 'Failed to cache manual restoration result'));
    }

    await this.logBillingEvent(orgId, 'rules.manual_restore', `Manual rule restoration: ${result.restoredCount} rules restored by admin`);

    return result;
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

    this.eventEmitter.emit('org.plan-changed', { orgId, newPlan });
    await this.logBillingEvent(orgId, 'checkout.completed', `Plan upgraded to ${newPlan}`);

    const stripe = getStripe();
    const sub = await stripe.subscriptions.retrieve(subscriptionId);
    if (sub.trial_end) {
      await this.logBillingEvent(
        orgId,
        'trial_started',
        `Pro trial started, ends ${new Date(sub.trial_end * 1000).toISOString()}`,
        session.id,
        { plan: newPlan, trialEnd: new Date(sub.trial_end * 1000).toISOString() },
      );
      await db.update(organizations)
        .set({ trialEndsAt: new Date(sub.trial_end * 1000) })
        .where(eq(organizations.id, orgId));
    }

    const restoreResult = await this.tryRestoreRules(orgId, 'checkout');
    if (restoreResult.restoredCount > 0 && this.redis) {
      await this.redis.set(`rules-restored:${orgId}`, JSON.stringify({ ...restoreResult, restoredAt: new Date().toISOString() }), 'EX', 600).catch((e) => log.debug({ error: String(e) }, 'Redis set best-effort'));
    }
    await this.refreshLastProcessedKey(orgId);
  }

  async handleSubscriptionUpdated(subscription: Stripe.Subscription) {
    const db = getDb();
    const customerId = subscription.customer as string;

    const [org] = await db.select(ORG_BILLING_COLUMNS).from(organizations).where(eq(organizations.stripeCustomerId, customerId)).limit(1);
    if (!org) return;

    const priceId = subscription.items.data[0]?.price?.id;
    const planInfo = priceId ? PRICE_MAP[priceId] : null;
    if (planInfo) {
      await db.update(organizations).set({
        plan: planInfo.plan,
        updatedAt: new Date(),
      }).where(eq(organizations.id, org.id));
      this.eventEmitter.emit('org.plan-changed', { orgId: org.id, newPlan: planInfo.plan });
      await this.logBillingEvent(org.id, 'subscription.updated', `Subscription updated to ${planInfo.plan}`);
    } else if (priceId) {
      log.warn({ priceId, customerId }, 'Stripe price ID not found in PRICE_MAP — skipping plan update');
    }

    if (subscription.trial_end) {
      await db.update(organizations)
        .set({ trialEndsAt: new Date(subscription.trial_end * 1000) })
        .where(eq(organizations.id, org.id));
    }

    if (org.paymentStatus !== 'active' && subscription.status === 'active') {
      if ((subscription as unknown as { previous_attributes?: { status?: string } }).previous_attributes?.status === 'trialing') {
        await this.logBillingEvent(org.id, 'trial_converted', 'Trial converted to paid subscription');
      }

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

      const restoreResult = await this.tryRestoreRules(org.id, 'subscription update');
      if (restoreResult.restoredCount > 0 && this.redis) {
        await this.redis.set(`rules-restored:${org.id}`, JSON.stringify({ ...restoreResult, restoredAt: new Date().toISOString() }), 'EX', 600).catch((e) => log.debug({ error: String(e) }, 'Redis set best-effort'));
      }
    }

    await this.refreshLastProcessedKey(org.id);
  }

  private async verifySubscriptionDeleted(subscriptionId: string): Promise<boolean> {
    try {
      const stripe = getStripe();
      const sub = await stripe.subscriptions.retrieve(subscriptionId);
      return sub.status === 'canceled' || sub.status === 'unpaid';
    } catch (err: unknown) {
      if (err instanceof Stripe.errors.StripeError && err.code === 'resource_missing') {
        return true;
      }
      log.warn({ err: String(err), subscriptionId }, 'Could not verify subscription status with Stripe');
      return true;
    }
  }

  private async verifyInvoicePaid(invoiceId: string): Promise<boolean> {
    try {
      const stripe = getStripe();
      const invoice = await stripe.invoices.retrieve(invoiceId);
      return invoice.status === 'paid';
    } catch (err: unknown) {
      log.warn({ err: String(err), invoiceId }, 'Could not verify invoice status with Stripe');
      return true;
    }
  }

  async handleSubscriptionDeleted(subscription: Stripe.Subscription) {
    const isActuallyDeleted = await this.verifySubscriptionDeleted(subscription.id);
    if (!isActuallyDeleted) {
      log.warn(
        { subscriptionId: subscription.id },
        'Received subscription_deleted event but Stripe shows subscription is still active — skipping',
      );
      return;
    }

    const db = getDb();
    const customerId = subscription.customer as string;

    const [org] = await db.select(ORG_BILLING_COLUMNS).from(organizations).where(eq(organizations.stripeCustomerId, customerId)).limit(1);
    if (!org) return;

    // Atomic: plan downgrade + rule disabling in single transaction
    const { disabledCount, disabledRuleIds } = await db.transaction(async (tx) => {
      await tx.update(organizations).set({
        plan: 'free',
        paymentStatus: 'unpaid',
        stripeSubscriptionId: null,
        updatedAt: new Date(),
      }).where(eq(organizations.id, org.id));

      const maxRules = PLAN_LIMITS.free.maxRules;
      const activeRules = await tx.select().from(rules)
        .where(and(eq(rules.orgId, org.id), sql`${rules.mode} != ${RULE_MODES.DISABLED}`))
        .orderBy(desc(rules.createdAt))
        .limit(500);

      const excessRules = activeRules.slice(maxRules);

      if (excessRules.length > 0) {
        const now = new Date();
        const modeGroups = new Map<string, string[]>();
        for (const rule of excessRules) {
          const ids = modeGroups.get(rule.mode) ?? [];
          ids.push(rule.id);
          modeGroups.set(rule.mode, ids);
        }

        for (const [mode, ids] of modeGroups) {
          await tx
            .update(rules)
            .set({
              previousMode: mode,
              mode: RULE_MODES.DISABLED,
              enabled: false,
              disabledByDowngrade: true,
              updatedAt: now,
            })
            .where(inArray(rules.id, ids));
        }
      }

      return { disabledCount: excessRules.length, disabledRuleIds: excessRules.map(r => r.id) };
    });

    if (disabledRuleIds.length > 0) {
      void this.rulesService.removeRuleJobs(disabledRuleIds)
        .catch(err => log.error({ error: String(err), orgId: org.id }, 'Failed to remove scheduler jobs during downgrade'));
    }

    await this.logBillingEvent(org.id, 'subscription.deleted', 'Subscription canceled — downgraded to Free', subscription.id);

    if (subscription.trial_end && subscription.status === 'canceled') {
      await this.logBillingEvent(org.id, 'trial_expired', 'Trial expired without payment method', subscription.id);
    }

    await this.refreshLastProcessedKey(org.id);

    if (org.deletionStatus === 'pending_deletion') {
      log.info({ orgId: org.id }, 'Skipping downgrade notification — org is pending deletion');
    } else {
      await this.sendDowngradeNotification(org, disabledCount);
    }
  }

  async cancelSubscription(orgId: string): Promise<void> {
    const stripe = getStripe();
    const db = getDb();
    const [org] = await db.select(ORG_BILLING_COLUMNS).from(organizations).where(eq(organizations.id, orgId)).limit(1);
    if (!org?.stripeSubscriptionId) return;

    await stripe.subscriptions.cancel(org.stripeSubscriptionId, {
      invoice_now: true,
    });
  }

  async cancelSubscriptionIdempotent(orgId: string): Promise<void> {
    const stripe = getStripe();
    const db = getDb();

    const [org] = await db.select(ORG_BILLING_COLUMNS).from(organizations).where(eq(organizations.id, orgId)).limit(1);
    if (!org?.stripeSubscriptionId) return;

    try {
      const subscription = await stripe.subscriptions.retrieve(org.stripeSubscriptionId);

      if (subscription.status === 'canceled' || subscription.status === 'incomplete_expired') {
        return;
      }

      await stripe.subscriptions.cancel(org.stripeSubscriptionId, {
        invoice_now: true,
      });
    } catch (error: unknown) {
      if (error instanceof Stripe.errors.StripeError && error.code === 'resource_missing') {
        return;
      }
      throw error;
    }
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

    await this.logBillingEvent(org.id, 'payment.failed', `Payment failed (attempt ${attemptCount})`);
    await this.refreshLastProcessedKey(org.id);

    await this.sendPaymentFailureNotification(org, attemptCount);

    if (isFirstFailure) {
      try {
        await this.paymentFailureQueue.add(
          'day3',
          { orgId: org.id, emailType: 'day3' },
          { delay: DUNNING_SCHEDULE.DAY_3.delay * TIME_MS.ONE_DAY, removeOnComplete: { count: 10 }, removeOnFail: { count: 5 }, jobId: `${org.id}-day3` },
        );
        await this.paymentFailureQueue.add(
          'day7',
          { orgId: org.id, emailType: 'day7' },
          { delay: DUNNING_SCHEDULE.DAY_7.delay * TIME_MS.ONE_DAY, removeOnComplete: { count: 10 }, removeOnFail: { count: 5 }, jobId: `${org.id}-day7` },
        );
        await this.paymentFailureQueue.add(
          'day12',
          { orgId: org.id, emailType: 'day12' },
          { delay: DUNNING_SCHEDULE.DAY_12.delay * TIME_MS.ONE_DAY, removeOnComplete: { count: 10 }, removeOnFail: { count: 5 }, jobId: `${org.id}-day12` },
        );
      } catch (error) {
        log.error({ error: String(error), orgId: org.id }, 'Failed to schedule billing reminder emails — dunning verification cron will catch this');
      }
    }
  }

  async handlePaymentSucceeded(invoice: Stripe.Invoice) {
    if (!invoice.customer) return;

    const isActuallyPaid = await this.verifyInvoicePaid(invoice.id);
    if (!isActuallyPaid) {
      log.warn(
        { invoiceId: invoice.id },
        'Received payment_succeeded event but Stripe shows invoice is not paid — skipping',
      );
      return;
    }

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

    await db
      .update(organizations)
      .set({
        paymentStatus: 'active',
        paymentFailedAt: null,
        paymentFailAttempts: 0,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, org.id));

    if (this.redis) {
      try {
        await this.redis.del(
          `dunning:sent:${org.id}:day3`,
          `dunning:sent:${org.id}:day7`,
          `dunning:sent:${org.id}:day12`,
        );
      } catch {
        // Non-critical cleanup — next failure cycle starts fresh regardless
      }
    }

    if (org.paymentStatus === 'unpaid' || org.paymentStatus === 'past_due') {
      const restoreResult = await this.tryRestoreRules(org.id, 'payment succeeded');
      if (restoreResult.restoredCount > 0 && this.redis) {
        await this.redis.set(`rules-restored:${org.id}`, JSON.stringify({ ...restoreResult, restoredAt: new Date().toISOString() }), 'EX', 600).catch((e) => log.debug({ error: String(e) }, 'Redis set best-effort'));
      }
    }

    await this.logBillingEvent(org.id, 'payment.succeeded', 'Payment received — subscription restored');
    await this.refreshLastProcessedKey(org.id);

    const [owner] = await db
      .select({ email: users.email, name: users.name })
      .from(users)
      .where(eq(users.id, org.ownerId))
      .limit(1);

    if (owner?.email) {
      const planName = org.plan.charAt(0).toUpperCase() + org.plan.slice(1);
      await this.notificationsService.notify({
        orgId: org.id,
        category: 'billing',
        title: 'Payment received',
        body: `Your ${planName} subscription is active. All features have been restored.`,
        actionUrl: `${appConfig.frontendUrl}/settings?tab=billing`,
        resourceType: 'billing',
        resourceId: org.id,
        severity: 'success',
        recipients: await this.recipientResolver.resolve(org.id, 'billing'),
        emailTemplateId: 'payment-succeeded',
        emailSubject: `Payment received — your ${planName} account is active`,
        emailData: {
          firstName: owner.name ?? 'there',
          planName,
          appUrl: appConfig.frontendUrl,
        },
      }).catch((err) => log.error({ error: String(err), orgId: org.id }, 'Failed to send payment success notification'));
    }
  }

  private async tryRestoreRules(
    orgId: string,
    context: string,
  ): Promise<{ restoredCount: number; byMode: Record<string, number>; schedulerFailures: Array<{ id: string; name: string }> }> {
    try {
      return await this.reEnableDowngradeDisabledRules(orgId);
    } catch (err) {
      log.error({ error: String(err), orgId }, `Rule restoration failed after ${context}`);
      const db = getDb();
      await db.update(organizations)
        .set({ rulesRestorationFailedAt: new Date(), updatedAt: new Date() })
        .where(eq(organizations.id, orgId));
      void this.systemEventListener.onBillingRestorationFailed(orgId)
        .catch(e => log.error({ error: String(e), orgId }, 'Failed to send restoration failure notification'));
      void this.recipientResolver.resolve(orgId, 'billing').then(recipients =>
        this.notificationsService.notify({
          orgId,
          category: 'billing',
          title: 'Some rules could not be restored',
          body: 'Your subscription is active, but some rules need manual re-enabling.',
          actionUrl: '/settings?tab=billing',
          resourceType: 'billing',
          resourceId: `restore-failed-${orgId}`,
          severity: 'warning',
          recipients,
          emailTemplateId: 'billing-recovery-complete',
          emailSubject: 'Your subscription is active — some rules need attention',
          emailData: { restoredCount: 0, byMode: {}, failedCount: -1 },
          suppressionKey: `billing-recovery:${orgId}`,
          suppressionWindowMs: 6 * 60 * 60 * 1000,
        }),
      ).catch(e => log.error({ error: String(e), orgId }, 'Failed to send partial-failure email'));
      return { restoredCount: 0, byMode: {}, schedulerFailures: [] };
    }
  }

  // ── Rule re-enablement helper ───────────────────────────────────────

  private async reEnableDowngradeDisabledRules(orgId: string): Promise<{ restoredCount: number; byMode: Record<string, number>; schedulerFailures: Array<{ id: string; name: string }> }> {
    const result = await this.rulesService.restoreDowngradedRules(orgId);

    const db = getDb();
    await db.update(organizations)
      .set({ rulesRestorationFailedAt: null, updatedAt: new Date() })
      .where(eq(organizations.id, orgId));

    if (result.restoredCount > 0) {
      const recipients = await this.recipientResolver.resolve(orgId, 'billing');
      await this.notificationsService.notify({
        orgId,
        category: 'billing',
        title: result.schedulerFailures.length > 0
          ? `${result.restoredCount} rules restored — ${result.schedulerFailures.length} need attention`
          : `${result.restoredCount} rules restored after upgrade`,
        body: result.schedulerFailures.length > 0
          ? `Rules restored but ${result.schedulerFailures.length} could not be activated. They will retry automatically.`
          : `Your rules have been restored: ${Object.entries(result.byMode).map(([m, c]) => `${c} → ${m}`).join(', ')}`,
        actionUrl: '/rules',
        resourceType: 'billing',
        resourceId: `restore-${orgId}`,
        severity: result.schedulerFailures.length > 0 ? 'warning' : 'success',
        recipients,
        emailTemplateId: 'billing-recovery-complete',
        emailSubject: result.schedulerFailures.length > 0
          ? 'Your rules are restored — some need attention'
          : 'Welcome back! Your rules are restored',
        emailData: { restoredCount: result.restoredCount, byMode: result.byMode, failedCount: result.schedulerFailures.length },
        suppressionKey: `billing-recovery:${orgId}`,
        suppressionWindowMs: 6 * 60 * 60 * 1000,
      }).catch((err) => log.error({ error: String(err), orgId }, 'Failed to send rule restore notification'));
    }

    return result;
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
        amount: `$${getPlanPrice(org.plan)}`,
        retryDate: new Date(Date.now() + DUNNING_SCHEDULE.DAY_3.delay * TIME_MS.ONE_DAY).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }),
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

  // ── Reconciliation ─────────────────────────────────────────────────

  private reconciliationJobs = new Map<string, {
    status: 'running' | 'completed' | 'failed';
    orgId: string;
    checked: number;
    total: number;
    drifted: { orgId: string; field: string; dbValue: string; stripeValue: string }[];
    errors: string[];
    startedAt: number;
    completedAt?: number;
  }>();

  private static readonly MAX_RECONCILIATION_JOBS = 50;

  startReconciliation(orgId: string): { jobId: string } {
    if (this.reconciliationJobs.size >= BillingService.MAX_RECONCILIATION_JOBS) {
      throw new AppException({
        code: 'RATE_LIMITED',
        message: 'Too many reconciliation jobs in progress. Please try again later.',
        status: HttpStatus.TOO_MANY_REQUESTS,
      });
    }

    const jobId = crypto.randomUUID();
    const job: {
      status: 'running' | 'completed' | 'failed';
      orgId: string;
      checked: number;
      total: number;
      drifted: { orgId: string; field: string; dbValue: string; stripeValue: string }[];
      errors: string[];
      startedAt: number;
      completedAt?: number;
    } = {
      status: 'running',
      orgId,
      checked: 0,
      total: 0,
      drifted: [],
      errors: [],
      startedAt: Date.now(),
    };
    this.reconciliationJobs.set(jobId, job);

    this.runReconciliation(job, orgId).catch((err) => {
      log.error({ err: String(err), jobId }, 'Reconciliation job failed');
      job.status = 'failed';
      job.errors.push(`Unexpected error: ${String(err)}`);
    });

    setTimeout(() => this.reconciliationJobs.delete(jobId), 90_000);

    return { jobId };
  }

  getReconciliationStatus(jobId: string, callerOrgId: string) {
    const job = this.reconciliationJobs.get(jobId);
    if (!job || job.orgId !== callerOrgId) return null;
    const { orgId: _orgId, ...result } = job;
    return result;
  }

  private async runReconciliation(
    job: NonNullable<ReturnType<typeof this.reconciliationJobs.get>>,
    orgId: string,
  ): Promise<void> {
    const stripe = getStripe();
    const db = getDb();

    const orgsWithSubs = await db
      .select({
        id: organizations.id,
        plan: organizations.plan,
        paymentStatus: organizations.paymentStatus,
        stripeSubscriptionId: organizations.stripeSubscriptionId,
      })
      .from(organizations)
      .where(and(eq(organizations.id, orgId), isNotNull(organizations.stripeSubscriptionId)))
      .limit(1);

    job.total = orgsWithSubs.length;

    for (const org of orgsWithSubs) {
      try {
        const sub = await stripe.subscriptions.retrieve(org.stripeSubscriptionId!);
        job.checked++;

        const priceId = sub.items.data[0]?.price?.id;
        const planInfo = priceId ? PRICE_MAP[priceId] : null;
        const expectedPlan = planInfo?.plan;
        if (expectedPlan && expectedPlan !== org.plan) {
          job.drifted.push({
            orgId: org.id,
            field: 'plan',
            dbValue: org.plan ?? 'free',
            stripeValue: expectedPlan,
          });
        }

        const expectedStatus = sub.status === 'active' ? 'active' :
          sub.status === 'past_due' ? 'past_due' : 'unpaid';
        if (expectedStatus !== org.paymentStatus) {
          job.drifted.push({
            orgId: org.id,
            field: 'paymentStatus',
            dbValue: org.paymentStatus ?? 'active',
            stripeValue: expectedStatus,
          });
        }
      } catch (err: unknown) {
        if (err instanceof Stripe.errors.StripeError && err.code === 'resource_missing') {
          if (org.plan !== 'free') {
            job.drifted.push({
              orgId: org.id,
              field: 'plan',
              dbValue: org.plan ?? 'free',
              stripeValue: 'free (subscription deleted)',
            });
          }
        } else {
          job.errors.push(`Failed to check org ${org.id}: ${String(err)}`);
        }
      }
    }

    job.status = 'completed';
    job.completedAt = Date.now();
  }

  async fixBillingDrift(
    callerOrgId: string,
    body: unknown,
  ): Promise<{ fixed: number; failedOrgIds?: string[] }> {
    const { z } = await import('zod');
    const VALID_PLANS = ['free', 'pro', 'team', 'business'] as const;
    const VALID_PAYMENT_STATUSES = ['active', 'past_due', 'unpaid'] as const;

    const fixBillingDriftSchema = z.object({
      fixes: z.array(z.object({
        orgId: z.string().uuid(),
        plan: z.enum(VALID_PLANS).optional(),
        paymentStatus: z.enum(VALID_PAYMENT_STATUSES).optional(),
      })).max(50),
    });

    const { fixes } = fixBillingDriftSchema.parse(body);

    const unauthorizedOrgs = fixes.filter(f => f.orgId !== callerOrgId);
    if (unauthorizedOrgs.length > 0) {
      throw new AppException({
        code: 'FORBIDDEN',
        message: 'Cannot modify billing state for other organizations',
        status: 403,
      });
    }

    const db = getDb();
    const now = new Date();

    type UpdateShape = { plan?: string; paymentStatus?: string };
    const groups = new Map<string, { updates: UpdateShape; orgIds: string[]; descriptions: Map<string, string> }>();

    for (const fix of fixes) {
      const updates: UpdateShape = {};
      if (fix.plan) updates.plan = fix.plan;
      if (fix.paymentStatus) updates.paymentStatus = fix.paymentStatus;
      if (Object.keys(updates).length === 0) continue;

      const key = JSON.stringify(updates);
      const group = groups.get(key) ?? { updates, orgIds: [] as string[], descriptions: new Map<string, string>() };
      group.orgIds.push(fix.orgId);
      group.descriptions.set(
        fix.orgId,
        `Billing state reconciled: ${Object.entries(updates).map(([k, v]) => `${k} → ${v}`).join(', ')}`,
      );
      groups.set(key, group);
    }

    let fixed = 0;
    const failedOrgIds: string[] = [];

    for (const [, group] of groups) {
      try {
        await db
          .update(organizations)
          .set({ ...group.updates, updatedAt: now })
          .where(inArray(organizations.id, group.orgIds));
        fixed += group.orgIds.length;
      } catch (err) {
        log.error({ err: String(err), orgIds: group.orgIds }, 'Batch billing fix failed for group');
        failedOrgIds.push(...group.orgIds);
      }
    }

    const successfulGroups = [...groups.values()].filter(
      (group) => !group.orgIds.some((id) => failedOrgIds.includes(id)),
    );
    const auditValues = successfulGroups.flatMap((group) =>
      group.orgIds.map((orgId) => ({
        orgId,
        eventType: 'reconciliation.fix',
        description: group.descriptions.get(orgId)!,
      })),
    );

    if (auditValues.length > 0) {
      try {
        await db.insert(billingEvents).values(auditValues);
      } catch (err) {
        log.error({ err: String(err), count: auditValues.length }, 'Failed to batch-log billing events');
      }
    }

    return { fixed, ...(failedOrgIds.length > 0 ? { failedOrgIds } : {}) };
  }

  // ── Webhook tracking helpers ─────────────────────────────────────────

  private async refreshLastProcessedKey(orgId: string): Promise<void> {
    if (!this.redis) return;
    try {
      await this.redis.set(
        `${LAST_PROCESSED_KEY_PREFIX}${orgId}`,
        Date.now().toString(),
        'EX',
        30 * 24 * 60 * 60,
      );
    } catch (err) {
      log.debug({ err: String(err), orgId }, 'Belt-and-suspenders Redis write failed — primary tracking not affected');
    }
  }

  async refreshPlanCache(orgId: string): Promise<{ plan: string }> {
    this.eventEmitter.emit('org.plan-changed', { orgId });
    const db = getDb();
    const [org] = await db
      .select({ plan: organizations.plan })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    return { plan: org?.plan ?? 'free' };
  }

  async getBillingEventSparkline(orgId: string): Promise<number[]> {
    const db = getDb();
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const rows = await db
      .select({
        day: sql<string>`to_char(${billingEvents.createdAt}, 'YYYY-MM-DD')`,
        count: sql<number>`cast(count(*) as int)`,
      })
      .from(billingEvents)
      .where(and(
        eq(billingEvents.orgId, orgId),
        gte(billingEvents.createdAt, sevenDaysAgo),
      ))
      .groupBy(sql`to_char(${billingEvents.createdAt}, 'YYYY-MM-DD')`)
      .orderBy(sql`to_char(${billingEvents.createdAt}, 'YYYY-MM-DD')`);

    const counts: number[] = [];
    for (let i = 6; i >= 0; i--) {
      const date = new Date(Date.now() - i * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
      const row = rows.find(r => r.day === date);
      counts.push(row?.count ?? 0);
    }
    return counts;
  }

  // ── Health ──────────────────────────────────────────────────────────

  async getBillingHealthData(orgId: string): Promise<{ syncStatus: 'synced' | 'stale' | 'drift_detected' | 'unknown'; lastEventAt: string | null }> {
    const db = getDb();

    const [lastEvent] = await db
      .select({ createdAt: billingEvents.createdAt })
      .from(billingEvents)
      .where(eq(billingEvents.orgId, orgId))
      .orderBy(desc(billingEvents.createdAt))
      .limit(1);

    const fortyEightHoursAgo = Date.now() - 48 * 3_600_000;
    const lastEventTime = lastEvent?.createdAt?.getTime() ?? 0;
    const isStale = lastEventTime > 0 && lastEventTime < fortyEightHoursAgo;

    return {
      syncStatus: isStale ? 'stale' : 'synced',
      lastEventAt: lastEvent?.createdAt?.toISOString() ?? null,
    };
  }

  // ── Self-service Stripe sync ────────────────────────────────────────

  async syncOrgBillingWithStripe(orgId: string): Promise<{
    synced: boolean;
    changes: { field: string; from: string; to: string }[];
  }> {
    const stripe = getStripe();
    const db = getDb();
    const changes: { field: string; from: string; to: string }[] = [];

    const [org] = await db
      .select({
        plan: organizations.plan,
        paymentStatus: organizations.paymentStatus,
        stripeSubscriptionId: organizations.stripeSubscriptionId,
      })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    if (!org?.stripeSubscriptionId) {
      return { synced: true, changes: [] };
    }

    try {
      const sub = await stripe.subscriptions.retrieve(org.stripeSubscriptionId);
      const priceId = sub.items.data[0]?.price?.id;
      const planInfo = priceId ? PRICE_MAP[priceId] : null;
      const expectedPlan = planInfo?.plan ?? org.plan;
      const expectedStatus = sub.status === 'active' ? 'active' :
        sub.status === 'past_due' ? 'past_due' : 'unpaid';

      const updates: Record<string, string> = {};
      if (expectedPlan && expectedPlan !== org.plan) {
        updates.plan = expectedPlan;
        changes.push({ field: 'plan', from: org.plan ?? 'free', to: expectedPlan });
      }
      if (expectedStatus !== org.paymentStatus) {
        updates.paymentStatus = expectedStatus;
        changes.push({ field: 'paymentStatus', from: org.paymentStatus ?? 'active', to: expectedStatus });
      }

      if (Object.keys(updates).length > 0) {
        await db.update(organizations).set({ ...updates, updatedAt: new Date() }).where(eq(organizations.id, orgId));
        await this.logBillingEvent(orgId, 'billing.sync', `Synced with Stripe: ${changes.map(c => `${c.field}: ${c.from} → ${c.to}`).join(', ')}`);
      }

      await this.refreshLastProcessedKey(orgId);
      return { synced: true, changes };
    } catch (err: unknown) {
      if (err instanceof Stripe.errors.StripeError && err.code === 'resource_missing') {
        if (org.plan !== 'free') {
          await db.update(organizations).set({ plan: 'free', paymentStatus: 'active', updatedAt: new Date() }).where(eq(organizations.id, orgId));
          changes.push({ field: 'plan', from: org.plan ?? 'free', to: 'free' });
          await this.logBillingEvent(orgId, 'billing.sync', 'Synced with Stripe: subscription no longer exists, downgraded to free');
        }
        return { synced: true, changes };
      }
      throw err;
    }
  }

  // ── Trial eligibility ──────────────────────────────────────────────

  private async hasOrgUsedTrial(orgId: string): Promise<boolean> {
    const db = getDb();
    const events = await db
      .select({ id: billingEvents.id })
      .from(billingEvents)
      .where(
        and(
          eq(billingEvents.orgId, orgId),
          eq(billingEvents.eventType, 'trial_started'),
        ),
      )
      .limit(1);
    return events.length > 0;
  }

  // ── Billing event logging ──────────────────────────────────────────

  private async logBillingEvent(
    orgId: string,
    eventType: string,
    description: string,
    stripeEventId?: string,
    metadata?: Record<string, unknown>,
  ): Promise<void> {
    try {
      const db = getDb();
      await db.insert(billingEvents).values({
        orgId,
        eventType,
        description,
        stripeEventId,
        metadata,
      });
    } catch (err) {
      log.error({ err: String(err), orgId, eventType }, 'Failed to log billing event');
    }
  }

  async getBillingEvents(orgId: string, cursor?: number) {
    const db = getDb();
    const query = db
      .select()
      .from(billingEvents)
      .where(
        cursor
          ? and(eq(billingEvents.orgId, orgId), lt(billingEvents.id, cursor))
          : eq(billingEvents.orgId, orgId),
      )
      .orderBy(desc(billingEvents.createdAt))
      .limit(20);

    const events = await query;
    const hasMore = events.length === 20;
    const nextCursor = hasMore ? events[events.length - 1].id : undefined;

    return { events, hasMore, nextCursor };
  }

  // ── Legacy Reconciliation (deprecated — use startReconciliation/fixBillingDrift) ────

  async getReconciliationMismatches(orgId: string) {
    const db = getDb();
    const stripe = getStripe();

    const [org] = await db
      .select({
        id: organizations.id,
        name: organizations.name,
        plan: organizations.plan,
        paymentStatus: organizations.paymentStatus,
        stripeSubscriptionId: organizations.stripeSubscriptionId,
      })
      .from(organizations)
      .where(and(
        eq(organizations.id, orgId),
        isNotNull(organizations.stripeSubscriptionId),
      ))
      .limit(1);

    if (!org) {
      return { status: 'healthy' as const, mismatches: [], checkedAt: new Date().toISOString() };
    }

    const mismatches: Array<{
      currentStatus: string;
      providerStatus: string;
      resolution: string;
      description: string;
      detectedAt: string;
    }> = [];

    try {
      const sub = await stripe.subscriptions.retrieve(org.stripeSubscriptionId!);
      const currentStatus = org.paymentStatus ?? 'active';

      if (sub.status === 'past_due' && currentStatus === 'active') {
        mismatches.push({
          currentStatus,
          providerStatus: sub.status,
          resolution: 'set_past_due',
          description: 'Payment is overdue according to your payment provider',
          detectedAt: new Date().toISOString(),
        });
      } else if (
        (sub.status === 'unpaid' || sub.status === 'canceled') &&
        currentStatus === 'active'
      ) {
        mismatches.push({
          currentStatus,
          providerStatus: sub.status,
          resolution: 'set_unpaid',
          description: 'Subscription is inactive according to your payment provider',
          detectedAt: new Date().toISOString(),
        });
      }
    } catch (err) {
      log.warn({ orgId, err }, 'Failed to check Stripe status for reconciliation');
      return { status: 'check_failed' as const, mismatches: [], checkedAt: new Date().toISOString() };
    }

    const status = mismatches.length > 0 ? 'mismatch_detected' as const : 'healthy' as const;
    await this.logBillingEvent(orgId, 'reconciliation.checked', `Reconciliation check completed: ${mismatches.length} mismatch(es) found`);
    return { status, mismatches, checkedAt: new Date().toISOString() };
  }

  async resolveReconciliationMismatch(orgId: string, action: string) {
    const validActions = ['set_past_due', 'set_unpaid'];
    if (!orgId || !validActions.includes(action)) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: `Invalid action "${action}". Must be one of: ${validActions.join(', ')}`,
        status: 400,
      });
    }

    const db = getDb();

    if (action === 'set_past_due') {
      await db.update(organizations).set({
        paymentStatus: 'past_due',
        paymentFailedAt: new Date(),
        paymentFailAttempts: 1,
        updatedAt: new Date(),
      }).where(eq(organizations.id, orgId));
    } else if (action === 'set_unpaid') {
      await db.update(organizations).set({
        paymentStatus: 'unpaid',
        updatedAt: new Date(),
      }).where(eq(organizations.id, orgId));
    }

    const [org] = await db
      .select({ ownerId: organizations.ownerId, name: organizations.name })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    if (org) {
      await this.notificationsService.notify({
        orgId,
        category: 'billing',
        title: 'Billing sync complete',
        body: `We noticed your billing was slightly out of sync and fixed it automatically. No action needed.`,
        actionUrl: '/settings/billing',
        resourceType: 'organization',
        resourceId: orgId,
        severity: 'info',
        recipients: [{ userId: org.ownerId, email: '', role: 'owner' }],
      }).catch((err) => log.error({ err }, 'Failed to notify owner of reconciliation fix'));

      await this.logBillingEvent(orgId, 'reconciliation.resolved', `Billing status reconciled: ${action}`);
    }

    return { resolved: true };
  }

  // ── Upgrade Analytics ──────────────────────────────────────────────

  async trackUpgradeEvent(orgId: string, userId: string, event: { type: string; resource: string; location: string; plan: string; metadata?: Record<string, string> }) {
    const db = getDb();
    const { upgradeAnalytics } = await import('@tinyops/db');
    await db.insert(upgradeAnalytics).values({
      orgId,
      userId,
      eventType: event.type,
      resource: event.resource,
      location: event.location,
      plan: event.plan,
      metadata: event.metadata ?? {},
    });
  }

  async trackUpgradeEvents(orgId: string, userId: string, events: Array<{ type: string; resource: string; location: string; plan: string; metadata?: Record<string, string> }>) {
    const db = getDb();
    const { upgradeAnalytics } = await import('@tinyops/db');
    await db.insert(upgradeAnalytics).values(
      events.map((event) => ({
        orgId,
        userId,
        eventType: event.type,
        resource: event.resource,
        location: event.location,
        plan: event.plan,
        metadata: event.metadata ?? {},
      })),
    );
  }

  async getUpgradeFunnel(orgId: string, days: number) {
    const db = getDb();
    const { upgradeAnalytics } = await import('@tinyops/db');
    const since = new Date(Date.now() - days * 86400000);

    const events = await db
      .select({
        eventType: upgradeAnalytics.eventType,
        count: sql<number>`count(*)::int`,
      })
      .from(upgradeAnalytics)
      .where(
        and(
          eq(upgradeAnalytics.orgId, orgId),
          gte(upgradeAnalytics.createdAt, since),
        ),
      )
      .groupBy(upgradeAnalytics.eventType)
      .limit(20);

    return { period: days, events };
  }
}
