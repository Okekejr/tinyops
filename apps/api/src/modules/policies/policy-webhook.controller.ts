import { Controller, Post, Param, Req, Headers, HttpCode, HttpStatus } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'crypto';
import type { Request } from 'express';
import { EnforcementService } from './enforcement.service';
import { PoliciesService } from './policies.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { getDb, organizations } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import { logger as rootLogger } from '../../common/logger';
import { AppException } from '../../common/app-exception';

const log = rootLogger.child({ service: 'PolicyWebhookController' });

@Controller('api/webhooks/github')
export class PolicyWebhookController {

  private readonly processedDeliveries = new Map<string, number>();

  constructor(
    private readonly enforcementService: EnforcementService,
    private readonly policiesService: PoliciesService,
    private readonly integrationsService: IntegrationsService,
  ) {}

  @Post(':orgId')
  @HttpCode(200)
  async receiveGitHubWebhook(
    @Param('orgId') orgId: string,
    @Headers() headers: Record<string, string>,
    @Req() req: Request,
  ) {
    const event = headers['x-github-event'];
    const deliveryId = headers['x-github-delivery'];
    const signature = headers['x-hub-signature-256'];

    if (event === 'ping') {
      return { ok: true, event: 'ping' };
    }

    const secret = await this.getWebhookSecret(orgId);
    if (secret) {
      if (!signature) {
        throw new AppException({ code: 'SESSION_EXPIRED', message: 'Missing X-Hub-Signature-256 header', status: HttpStatus.UNAUTHORIZED, recoverable: false });
      }
      const rawBody = JSON.stringify(req.body);
      const expected = 'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex');
      const sigBuf = Buffer.from(signature);
      const expBuf = Buffer.from(expected);
      if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
        throw new AppException({ code: 'SESSION_EXPIRED', message: 'Invalid webhook signature', status: HttpStatus.UNAUTHORIZED, recoverable: false });
      }
    }

    if (event !== 'pull_request') {
      return { ok: true, processed: false, reason: `Ignored event: ${event}` };
    }

    if (deliveryId) {
      const dedupKey = `policy:${orgId}:${deliveryId}`;
      if (this.processedDeliveries.has(dedupKey)) {
        return { ok: true, processed: false, reason: 'Duplicate delivery' };
      }
      this.processedDeliveries.set(dedupKey, Date.now());
      this.cleanupDeliveryCache();
    }

    const body = req.body as Record<string, unknown>;
    const action = typeof body.action === 'string' ? body.action : null;

    if (!action) {
      return { ok: false, error: 'Missing or invalid action field' };
    }

    const relevantActions = ['opened', 'synchronize', 'reopened', 'labeled', 'unlabeled'];
    if (!relevantActions.includes(action)) {
      return { ok: true, processed: false, reason: `Ignored action: ${action}` };
    }

    const pr = body.pull_request as Record<string, unknown> | undefined;
    const repoData = body.repository as Record<string, unknown> | undefined;

    if (!pr || !repoData) {
      return { ok: false, error: 'Missing pull_request or repository data' };
    }

    const repo = typeof repoData.full_name === 'string' ? repoData.full_name : null;
    const prNumber = typeof pr.number === 'number' ? pr.number : null;
    const head = pr.head as Record<string, unknown> | undefined;
    const sha = typeof head?.sha === 'string' ? head.sha : null;

    if (!repo || !prNumber || !sha) {
      log.warn({ orgId, repo, prNumber, sha }, 'Incomplete PR payload');
      return { ok: false, error: 'Incomplete pull_request payload: missing repo, prNumber, or sha' };
    }

    log.info({ repo, prNumber, action, sha: sha.slice(0, 7) }, 'Policy evaluation triggered');

    if (action === 'synchronize') {
      this.postPendingStatuses(orgId, repo, sha)
        .catch((error) => log.warn({ error: String(error), orgId, repo, sha }, 'Failed to post pending statuses'));
    }

    this.enforcementService
      .evaluatePoliciesForPR(orgId, repo, prNumber, sha)
      .catch((err) => {
        log.error({ err }, 'Background evaluation failed');
      });

    return { ok: true, processed: true };
  }

  private async getWebhookSecret(orgId: string): Promise<string | null> {
    const db = getDb();
    const [org] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    // policyWebhookSecret column does not exist yet — always returns null.
    const record = org as Record<string, unknown> | undefined;
    const secret = record?.policyWebhookSecret;
    return typeof secret === 'string' ? secret : null;
  }

  private async postPendingStatuses(orgId: string, repo: string, sha: string) {
    const matchingPolicies = await this.policiesService.findByOrgAndRepo(orgId, repo);
    for (const policy of matchingPolicies) {
      try {
        await this.integrationsService.executeAction(orgId, 'github', 'set_commit_status', {
          sha,
          state: 'pending',
          context: `TinyOps/${policy.slug}`,
          description: 'Evaluating...',
        }, { repo });
      } catch {
        // best-effort
      }
    }
  }

  private cleanupDeliveryCache() {
    const fiveMinutesAgo = Date.now() - 5 * 60 * 1000;
    for (const [key, timestamp] of this.processedDeliveries) {
      if (timestamp < fiveMinutesAgo) {
        this.processedDeliveries.delete(key);
      }
    }
  }
}
