import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { LifecycleSchedulerService } from './lifecycle-scheduler.service';

@Injectable()
export class LifecycleEventListener {
  constructor(private readonly scheduler: LifecycleSchedulerService) {}

  @OnEvent('org.plan-changed')
  async handlePlanChanged(payload: { orgId: string; newPlan?: string }): Promise<void> {
    if (payload.newPlan && payload.newPlan !== 'free') {
      await this.scheduler.cancelSequence(payload.orgId, 'upgraded');
    }
  }

  @OnEvent('notification.category.disabled')
  async handleCategoryDisabled(payload: { orgId: string; category: string }): Promise<void> {
    if (payload.category === 'onboarding') {
      await this.scheduler.cancelSequence(payload.orgId, 'unsubscribed');
    }
  }

  @OnEvent('account.deletion.confirmed')
  async handleAccountDeletion(payload: { orgId: string }): Promise<void> {
    await this.scheduler.cancelSequence(payload.orgId, 'account_deletion');
  }
}
