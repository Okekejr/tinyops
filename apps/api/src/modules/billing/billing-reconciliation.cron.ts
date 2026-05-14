import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { getDb, organizations } from '@tinyops/db';
import { isNotNull } from 'drizzle-orm';
import { BillingService } from './billing.service';
import { logger as rootLogger } from '../../common/logger';
import { CRON_PATTERNS, TIMEOUTS } from '../../common/queue-config';

const log = rootLogger.child({ service: 'BillingReconciliationCron' });

@Injectable()
export class BillingReconciliationCron {
  constructor(
    private readonly billingService: BillingService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  @Cron(CRON_PATTERNS.BILLING_RECONCILIATION)
  async reconcile() {
    log.info('Running daily billing reconciliation');
    const start = Date.now();

    const db = getDb();
    const orgsWithSubs = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(isNotNull(organizations.stripeSubscriptionId))
      .limit(200);

    let mismatchCount = 0;
    let failedCount = 0;
    let processedCount = 0;
    let deadlineReached = false;

    for (const org of orgsWithSubs) {
      if (Date.now() - start > TIMEOUTS.BILLING_RECONCILIATION_MS) {
        deadlineReached = true;
        log.warn(
          { processedCount, totalOrgs: orgsWithSubs.length, elapsedMs: Date.now() - start },
          'Billing reconciliation deadline reached — remaining orgs deferred to next cycle',
        );
        break;
      }

      // eslint-disable-next-line tinyops/no-await-in-loop -- Sequential Stripe calls with deadline guard (QR-010 satisfied)
      const result = await this.billingService.getReconciliationMismatches(org.id);
      if (result.status === 'mismatch_detected') {
        mismatchCount += result.mismatches.length;
      } else if (result.status === 'check_failed') {
        failedCount++;
      }
      processedCount++;
    }

    this.eventEmitter.emit('billing.reconciliation.completed', {
      status: deadlineReached ? 'partial' : (failedCount > 0 ? 'issues' : 'complete'),
      processedCount,
      totalOrgs: orgsWithSubs.length,
      mismatchCount,
      failedCount,
      elapsedMs: Date.now() - start,
    });

    if (mismatchCount > 0 || failedCount > 0) {
      log.warn({ mismatchCount, failedCount, processedCount, totalOrgs: orgsWithSubs.length }, 'Billing reconciliation found issues');
    } else {
      log.info({ processedCount, totalOrgs: orgsWithSubs.length, elapsedMs: Date.now() - start }, 'Billing reconciliation complete');
    }
  }
}
