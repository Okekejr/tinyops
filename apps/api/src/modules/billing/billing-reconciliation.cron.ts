import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { getDb, organizations } from '@tinyops/db';
import { isNotNull } from 'drizzle-orm';
import { BillingService } from './billing.service';
import { logger as rootLogger } from '../../common/logger';
import { CRON_PATTERNS } from '../../common/queue-config';

const log = rootLogger.child({ service: 'BillingReconciliationCron' });

@Injectable()
export class BillingReconciliationCron {
  constructor(private readonly billingService: BillingService) {}

  @Cron(CRON_PATTERNS.BILLING_RECONCILIATION)
  async reconcile() {
    log.info('Running daily billing reconciliation');

    const db = getDb();
    const orgsWithSubs = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(isNotNull(organizations.stripeSubscriptionId))
      .limit(200);

    let mismatchCount = 0;
    let failedCount = 0;

    for (const org of orgsWithSubs) {
      const result = await this.billingService.getReconciliationMismatches(org.id);
      if (result.status === 'mismatch_detected') {
        mismatchCount += result.mismatches.length;
      } else if (result.status === 'check_failed') {
        failedCount++;
      }
    }

    if (mismatchCount > 0 || failedCount > 0) {
      log.warn({ mismatchCount, failedCount, totalOrgs: orgsWithSubs.length }, 'Billing reconciliation found issues');
    } else {
      log.info({ totalOrgs: orgsWithSubs.length }, 'Billing reconciliation: all healthy');
    }
  }
}
