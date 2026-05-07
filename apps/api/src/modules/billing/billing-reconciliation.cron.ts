import { Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { BillingService } from './billing.service';
import { logger as rootLogger } from '../../common/logger';

const log = rootLogger.child({ service: 'BillingReconciliationCron' });

@Injectable()
export class BillingReconciliationCron {
  constructor(private readonly billingService: BillingService) {}

  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async reconcile() {
    log.info('Running daily billing reconciliation');
    const result = await this.billingService.getReconciliationMismatches();

    if (result.mismatches.length > 0) {
      log.warn(
        { count: result.mismatches.length, mismatches: result.mismatches },
        'Billing reconciliation found mismatches',
      );
    } else {
      log.info('Billing reconciliation: all healthy');
    }
  }
}
