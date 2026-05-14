import { Injectable } from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import { RecipientResolver } from './recipient-resolver';

@Injectable()
export class SystemEventListener {
  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly recipientResolver: RecipientResolver,
  ) {}

  async onBillingRestorationFailed(orgId: string): Promise<void> {
    await this.notificationsService.notify({
      orgId,
      category: 'system_alerts',
      title: 'Rule restoration requires attention',
      body: 'Your payment was recovered but some rules could not be automatically restored. Click to review and re-enable them.',
      actionUrl: '/settings?tab=billing',
      resourceType: 'billing',
      resourceId: `restore-failed:${orgId}`,
      severity: 'warning',
      recipients: await this.recipientResolver.resolve(orgId, 'billing'),
    });
  }

  async onRecoveryStalled(orgId: string, attempts: number): Promise<void> {
    await this.notificationsService.notify({
      orgId,
      category: 'system_alerts',
      title: 'PR Health monitoring needs attention',
      body: `We attempted auto-recovery ${attempts} times without success. Try: re-authorize your GitHub connection, verify repository access, or contact support.`,
      actionUrl: '/pr-health?action=retry-recovery',
      resourceType: 'pr_health',
      resourceId: `recovery-stalled:${orgId}`,
      severity: 'warning',
      recipients: await this.recipientResolver.resolve(orgId, 'system_alerts'),
      suppressionKey: `recovery-stalled:${orgId}`,
      suppressionWindowMs: 24 * 3_600_000,
    });
  }

  async onProcessorDegraded(orgId: string, processorName: string, label: string, staleHours: number): Promise<void> {
    const body = staleHours < 4
      ? `Some ${label.toLowerCase()} may be temporarily delayed. We're monitoring this automatically — no action needed.`
      : `${label} delivery is delayed. If this persists, contact support for assistance.`;

    await this.notificationsService.notify({
      orgId,
      category: 'system_alerts',
      title: `${label} delivery delayed`,
      body,
      actionUrl: '/settings?tab=notifications',
      resourceType: 'system',
      resourceId: `processor-degraded:${processorName}`,
      severity: staleHours < 4 ? 'info' : 'warning',
      recipients: await this.recipientResolver.resolve(orgId, 'system_alerts'),
      suppressionKey: `processor-degraded:${processorName}`,
      suppressionWindowMs: 4 * 3_600_000,
    });
  }
}
