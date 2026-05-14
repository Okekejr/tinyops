import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { getDb, integrations } from '@tinyops/db';
import { eq, and, isNotNull } from 'drizzle-orm';
import { IntegrationsService } from './integrations.service';
import { logger as rootLogger } from '../../common/logger';
import { CRON_PATTERNS } from '../../common/queue-config';

const log = rootLogger.child({ service: 'IntegrationHealthSweep' });
const CONCURRENCY = 3;

@Injectable()
export class IntegrationHealthSweepCron {
  private sweepInProgress = false;

  constructor(private readonly integrationsService: IntegrationsService) {}

  @Cron(CRON_PATTERNS.INTEGRATION_HEALTH_SWEEP)
  async sweep() {
    if (this.sweepInProgress) {
      log.info('Health sweep: previous sweep still running, skipping');
      return;
    }
    this.sweepInProgress = true;

    try {
      log.info('Running integration health sweep');
      const db = getDb();

      const connected = await db
        .select({ orgId: integrations.orgId, provider: integrations.provider })
        .from(integrations)
        .where(and(
          eq(integrations.status, 'active'),
          isNotNull(integrations.status),
        ))
        .limit(200);

      let checked = 0;
      let unhealthy = 0;

      for (let i = 0; i < connected.length; i += CONCURRENCY) {
        const batch = connected.slice(i, i + CONCURRENCY);
        const results = await Promise.allSettled(
          batch.map(({ orgId, provider }) =>
            this.integrationsService.checkHealth(orgId, provider)
              .then((result) => {
                checked++;
                if (!result.healthy) unhealthy++;
              }),
          ),
        );
        for (const result of results) {
          if (result.status === 'rejected') {
            log.error({ error: String(result.reason) }, 'Health sweep: check failed');
          }
        }
      }

      log.info({ checked, unhealthy, total: connected.length }, 'Integration health sweep complete');
    } finally {
      this.sweepInProgress = false;
    }
  }
}
