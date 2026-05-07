import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { NotificationsService } from './notifications.service';
import { RecipientResolver } from './recipient-resolver';
import { logger as rootLogger } from '../../common/logger';

const log = rootLogger.child({ service: 'GapAlertListener' });

interface GapStartedPayload {
  orgId: string;
  policyId: string;
  policyName: string;
  cause: string;
  startedAt: string;
}

interface GapEndedPayload {
  orgId: string;
  policyId: string;
  policyName: string;
  endedAt: string;
  startedAt: string | null;
  affectedPRCount: number;
}

@Injectable()
export class GapAlertListener {
  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly recipientResolver: RecipientResolver,
  ) {}

  @OnEvent('enforcement.gap.started')
  async handleGapStarted(payload: GapStartedPayload): Promise<void> {
    log.info({ orgId: payload.orgId, policyId: payload.policyId, cause: payload.cause }, 'Enforcement gap started');

    try {
      const recipients = await this.recipientResolver.resolve(payload.orgId, 'system_alerts');

      await this.notificationsService.notify({
        orgId: payload.orgId,
        category: 'system_alerts',
        title: `Checks paused: ${payload.policyName}`,
        body: `Policy "${payload.policyName}" is temporarily skipping checks. PRs merging now will not be verified against this policy.`,
        actionUrl: `/policies/${payload.policyId}?tab=gaps`,
        resourceType: 'policy',
        resourceId: payload.policyId,
        severity: 'warning',
        recipients,
        suppressionKey: `gap-start:${payload.policyId}`,
        suppressionWindowMs: 30 * 60 * 1000,
      });
    } catch (err) {
      log.error({ err, orgId: payload.orgId }, 'Failed to send gap-started notification');
    }
  }

  @OnEvent('enforcement.gap.ended')
  async handleGapEnded(payload: GapEndedPayload): Promise<void> {
    log.info({ orgId: payload.orgId, policyId: payload.policyId, affectedPRs: payload.affectedPRCount }, 'Enforcement gap ended');

    try {
      const recipients = await this.recipientResolver.resolve(payload.orgId, 'system_alerts');
      const count = payload.affectedPRCount;

      await this.notificationsService.notify({
        orgId: payload.orgId,
        category: 'system_alerts',
        title: `Checks resumed: ${payload.policyName}`,
        body: `Policy "${payload.policyName}" is back to normal. ${count} PR${count !== 1 ? 's' : ''} merged during the gap without verification.`,
        actionUrl: `/policies/${payload.policyId}?tab=gaps`,
        resourceType: 'policy',
        resourceId: payload.policyId,
        severity: count > 0 ? 'warning' : 'success',
        recipients,
        suppressionKey: `gap-end:${payload.policyId}`,
        suppressionWindowMs: 5 * 60 * 1000,
      });
    } catch (err) {
      log.error({ err, orgId: payload.orgId }, 'Failed to send gap-ended notification');
    }
  }
}
