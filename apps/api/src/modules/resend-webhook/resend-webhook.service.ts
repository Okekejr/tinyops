import { Injectable } from '@nestjs/common';
import { Webhook } from 'svix';
import { getDb, users, notificationPreferences, orgMembers, lifecycleEmails } from '@tinyops/db';
import { eq, and, not, inArray, isNull } from 'drizzle-orm';
import { logger } from '../../common/logger';
import { appConfig } from '../../common/app-config';
import { MANDATORY_CATEGORIES, DEFAULT_PREFERENCES } from '../notifications/constants';

@Injectable()
export class ResendWebhookService {
  private readonly svixWebhook: Webhook | null;

  constructor() {
    const secret = appConfig.resendWebhookSecret;
    this.svixWebhook = secret ? new Webhook(secret) : null;
  }

  verifySignature(
    payload: string | Buffer,
    headers: Record<string, string>,
  ): Record<string, unknown> {
    if (!this.svixWebhook) {
      throw new Error('RESEND_WEBHOOK_SECRET not configured');
    }
    const body =
      typeof payload === 'string' ? payload : payload.toString('utf-8');
    return this.svixWebhook.verify(body, headers) as Record<string, unknown>;
  }

  async handleEvent(event: Record<string, unknown>): Promise<{ received: boolean }> {
    const eventType = event.type as string;
    const data = event.data as Record<string, unknown>;

    logger.info({ eventType }, 'Processing Resend webhook event');

    switch (eventType) {
      case 'email.delivered':
        await this.handleDelivered(data);
        break;
      case 'email.bounced':
        await this.handleBounced(data);
        break;
      case 'email.complained':
        await this.handleComplained(data);
        break;
      case 'email.failed':
        this.handleFailed(data);
        break;
      case 'email.delivery_delayed':
        logger.info({ data }, 'Email delivery delayed');
        break;
      case 'email.opened':
      case 'email.clicked': {
        logger.info({ eventType, to: data.to }, 'Email engagement event');

        try {
          const lifecycleTag = (data.tags as Array<{ name: string; value: string }> | undefined)
            ?.find((t) => t.name === 'lifecycleEmailId');
          if (lifecycleTag?.value) {
            const db = getDb();
            const field = eventType === 'email.opened' ? 'openedAt' : 'clickedAt';
            await db.update(lifecycleEmails)
              .set({ [field]: new Date() })
              .where(and(
                eq(lifecycleEmails.id, lifecycleTag.value),
                isNull(lifecycleEmails[field]),
              ));
          }
        } catch (err) {
          logger.error({ err: String(err), eventType }, 'Failed to track lifecycle engagement');
        }
        break;
      }
      default:
        logger.info({ eventType }, 'Unhandled Resend webhook event');
    }

    return { received: true };
  }

  private async handleDelivered(data: Record<string, unknown>): Promise<void> {
    const to = this.extractRecipient(data);
    if (!to) return;
    logger.info({ to }, 'Email delivered');
  }

  private async handleBounced(data: Record<string, unknown>): Promise<void> {
    const to = this.extractRecipient(data);
    if (!to) return;

    logger.warn({ to }, 'Email bounced — marking user email as invalid');

    const db = getDb();
    await db
      .update(users)
      .set({
        emailBouncedAt: new Date(),
        emailSuppressionReason: 'bounced',
      })
      .where(eq(users.email, to));
  }

  private async handleComplained(data: Record<string, unknown>): Promise<void> {
    const to = this.extractRecipient(data);
    if (!to) return;

    logger.warn({ to }, 'Spam complaint received — auto-unsubscribing user');

    const db = getDb();

    await db.transaction(async (tx) => {
      const [user] = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, to))
        .limit(1);

      if (!user) return;

      const now = new Date();

      await tx
        .update(users)
        .set({
          emailBouncedAt: now,
          emailSuppressionReason: 'complained',
        })
        .where(eq(users.id, user.id));

      await tx
        .update(notificationPreferences)
        .set({ emailEnabled: false, updatedAt: now, updatedVia: 'spam_complaint' })
        .where(
          and(
            eq(notificationPreferences.userId, user.id),
            not(inArray(notificationPreferences.category, MANDATORY_CATEGORIES)),
          ),
        );

      const NON_MANDATORY = Object.keys(DEFAULT_PREFERENCES).filter(
        (c) => !MANDATORY_CATEGORIES.includes(c),
      );

      const userOrgs = await tx
        .select({ orgId: orgMembers.orgId })
        .from(orgMembers)
        .where(eq(orgMembers.userId, user.id));

      if (userOrgs.length > 0) {
        const existingPrefs = await tx
          .select({
            orgId: notificationPreferences.orgId,
            category: notificationPreferences.category,
          })
          .from(notificationPreferences)
          .where(
            and(
              eq(notificationPreferences.userId, user.id),
              inArray(notificationPreferences.orgId, userOrgs.map((o) => o.orgId)),
            ),
          );

        const existingByOrg = new Map<string, Set<string>>();
        for (const pref of existingPrefs) {
          const set = existingByOrg.get(pref.orgId) ?? new Set();
          set.add(pref.category);
          existingByOrg.set(pref.orgId, set);
        }

        const insertValues = userOrgs.flatMap((org) => {
          const existingSet = existingByOrg.get(org.orgId) ?? new Set();
          return NON_MANDATORY
            .filter((c) => !existingSet.has(c))
            .map((category) => ({
              userId: user.id,
              orgId: org.orgId,
              category,
              emailEnabled: false,
              emailFrequency: DEFAULT_PREFERENCES[category]?.emailFrequency ?? 'immediate',
              updatedAt: now,
              updatedVia: 'spam_complaint' as const,
            }));
        });

        if (insertValues.length > 0) {
          await tx
            .insert(notificationPreferences)
            .values(insertValues)
            .onConflictDoNothing();
        }
      }
    });
  }

  private handleFailed(data: Record<string, unknown>): void {
    const to = this.extractRecipient(data);
    logger.error(
      { to, error: data.error ?? data.message },
      'Email sending failed',
    );
  }

  private extractRecipient(data: Record<string, unknown>): string | null {
    const to = data.to;
    if (Array.isArray(to) && to.length > 0) return String(to[0]);
    if (typeof to === 'string') return to;
    return null;
  }
}
