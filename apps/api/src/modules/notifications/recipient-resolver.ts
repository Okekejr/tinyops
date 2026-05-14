import { Injectable } from '@nestjs/common';
import { getDb, organizations, orgMembers, users } from '@tinyops/db';
import { eq, and } from 'drizzle-orm';

export interface NotificationRecipient {
  userId: string | null;
  email: string;
  role: string;
  reason?: string;
}

interface RecipientContext {
  ruleCreatorId?: string;
  requesterId?: string;
  deployerId?: string;
  integratorId?: string;
}

@Injectable()
export class RecipientResolver {
  async resolve(
    orgId: string,
    category: string,
    context?: RecipientContext,
  ): Promise<NotificationRecipient[]> {
    const db = getDb();

    const [org] = await db
      .select({ ownerId: organizations.ownerId })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    if (!org) return [];

    const owner = await this.getUser(org.ownerId);
    if (!owner) return [];

    const ownerRecipient: NotificationRecipient = {
      userId: org.ownerId,
      email: owner.email,
      role: 'owner',
      reason: 'org owner',
    };

    const adminsWithReason = async () =>
      (await this.getAdmins(orgId, org.ownerId)).map((a) => ({ ...a, reason: 'org admin' }));

    switch (category) {
      case 'billing':
      case 'security':
        return [ownerRecipient, ...(await adminsWithReason())];

      case 'approvals':
        return [ownerRecipient, ...(await adminsWithReason())];

      case 'pr_health':
        return [ownerRecipient, ...(await adminsWithReason())];

      case 'rule_alerts': {
        const recipients = [ownerRecipient];
        if (context?.ruleCreatorId && context.ruleCreatorId !== org.ownerId) {
          const creator = await this.getUser(context.ruleCreatorId);
          if (creator) {
            recipients.push({
              userId: context.ruleCreatorId,
              email: creator.email,
              role: 'member',
              reason: 'rule creator',
            });
          }
        }
        return [...recipients, ...(await adminsWithReason())];
      }

      case 'cost_guard':
      case 'deploy_safety':
      case 'policy_violations':
      case 'data_availability':
        return [ownerRecipient, ...(await adminsWithReason())];

      case 'integration_issues': {
        const recipients = [ownerRecipient];
        if (context?.integratorId && context.integratorId !== org.ownerId) {
          const integrator = await this.getUser(context.integratorId);
          if (integrator) {
            recipients.push({
              userId: context.integratorId,
              email: integrator.email,
              role: 'member',
              reason: 'integration owner',
            });
          }
        }
        return [...recipients, ...(await adminsWithReason())];
      }

      case 'team_updates':
      case 'system_alerts':
        return [ownerRecipient, ...(await adminsWithReason())];

      default:
        return [ownerRecipient];
    }
  }

  private async getAdmins(
    orgId: string,
    excludeUserId: string,
  ): Promise<NotificationRecipient[]> {
    const db = getDb();
    const rows = await db
      .select({ userId: orgMembers.userId, email: users.email })
      .from(orgMembers)
      .innerJoin(users, eq(users.id, orgMembers.userId))
      .where(
        and(
          eq(orgMembers.orgId, orgId),
          eq(orgMembers.role, 'admin'),
        ),
      )
      .limit(100);

    return rows
      .filter((r) => r.userId !== excludeUserId)
      .map((r) => ({ userId: r.userId, email: r.email, role: 'admin' }));
  }

  private async getUser(
    userId: string,
  ): Promise<{ email: string } | undefined> {
    const db = getDb();
    const [user] = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return user;
  }
}
