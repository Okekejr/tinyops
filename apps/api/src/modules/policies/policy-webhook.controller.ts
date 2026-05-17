import {
  Controller,
  Post,
  Param,
  Req,
  Res,
  Headers,
  HttpCode,
  HttpStatus,
  ParseUUIDPipe,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request, Response } from 'express';
import { EnforcementService } from './enforcement.service';
import { PoliciesService } from './policies.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { PolicyWebhookService } from './policy-webhook.service';
import { PolicyEvaluationQueueService } from './policy-evaluation-queue.service';
import { getDb, organizations } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import { WEBHOOK_DELIVERY_STATUS } from '@tinyops/shared';
import { logger as rootLogger } from '../../common/logger';
import { AppException } from '../../common/app-exception';
import { Public } from '../auth/decorators/public.decorator';

const log = rootLogger.child({ service: 'PolicyWebhookController' });
const MAX_PAYLOAD_BYTES = 256 * 1024;

@Public()
@Controller('api/webhooks/github')
export class PolicyWebhookController {
  constructor(
    private readonly enforcementService: EnforcementService,
    private readonly policiesService: PoliciesService,
    private readonly integrationsService: IntegrationsService,
    private readonly webhookService: PolicyWebhookService,
    private readonly evalQueueService: PolicyEvaluationQueueService,
  ) {}

  @Post(':orgId')
  @HttpCode(200)
  async receiveGitHubWebhook(
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Headers() headers: Record<string, string>,
    @Req() req: RawBodyRequest<Request>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const rawBody = req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
    const bodySize = rawBody.length;
    const rawIp = (headers['x-forwarded-for'] ?? req.ip)?.split(',')[0]?.trim() ?? null;
    const sourceIp = rawIp ? rawIp.slice(0, 45) : null;

    if (bodySize > MAX_PAYLOAD_BYTES) {
      await this.webhookService.logDelivery({
        orgId,
        status: WEBHOOK_DELIVERY_STATUS.REJECTED,
        statusCode: 413,
        rejectReason: 'payload_too_large',
        requestBodySize: bodySize,
        sourceIp,
      });
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Payload exceeds 256KB limit',
        status: HttpStatus.PAYLOAD_TOO_LARGE,
      });
    }

    const contentType = headers['content-type'] ?? '';
    if (!contentType.includes('application/json')) {
      await this.webhookService.logDelivery({
        orgId,
        status: WEBHOOK_DELIVERY_STATUS.REJECTED,
        statusCode: 415,
        rejectReason: 'unsupported_content_type',
        requestBodySize: bodySize,
        sourceIp,
      });
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Content-Type must be application/json',
        status: HttpStatus.UNSUPPORTED_MEDIA_TYPE,
      });
    }

    const db = getDb();
    const [org] = await db
      .select({
        id: organizations.id,
        policyWebhookSecret: organizations.policyWebhookSecret,
        policySignatureEnforcedAt: organizations.policySignatureEnforcedAt,
      })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    if (!org) {
      throw new AppException({
        code: 'NOT_FOUND',
        message: 'Organization not found',
        status: HttpStatus.NOT_FOUND,
        recoverable: false,
      });
    }

    const rateCheck = await this.webhookService.checkRateLimit(orgId);
    if (!rateCheck.allowed) {
      const status = rateCheck.mode === 'memory-fallback' ? WEBHOOK_DELIVERY_STATUS.THROTTLED_DEGRADED : WEBHOOK_DELIVERY_STATUS.RATE_LIMITED;
      await this.webhookService.logDelivery({
        orgId,
        status,
        statusCode: 429,
        rejectReason: status,
        requestBodySize: bodySize,
        sourceIp,
        responseRetryAfter: rateCheck.retryAfterSeconds,
        responseRateLimitRemaining: rateCheck.remaining,
      });
      const retryAfter = Math.max(0, rateCheck.retryAfterSeconds);
      res.setHeader('Retry-After', String(retryAfter));
      res.setHeader('X-RateLimit-Remaining', String(rateCheck.remaining));
      res.setHeader('X-RateLimit-Reset', String(Math.floor((Date.now() + retryAfter * 1000) / 1000)));
      throw new AppException({
        code: 'RATE_LIMITED',
        message: 'Too many webhook requests',
        status: HttpStatus.TOO_MANY_REQUESTS,
      });
    }

    const event = headers['x-github-event'];
    const deliveryId = headers['x-github-delivery'];
    const signature = headers['x-hub-signature-256'];

    let signatureValid: string = 'unconfigured';
    let secrets: { current: string | null; previous: string | null; previousExpiresAt: Date | null };

    try {
      secrets = await this.webhookService.getDecryptedSecret(orgId);
    } catch {
      await this.webhookService.logDelivery({
        orgId,
        status: WEBHOOK_DELIVERY_STATUS.REJECTED,
        statusCode: 500,
        event,
        deliveryId,
        signatureValid: 'decryption_error',
        rejectReason: 'decryption_error',
        requestBodySize: bodySize,
        sourceIp,
      });
      throw new AppException({
        code: 'INTERNAL_ERROR',
        message: 'Signature verification unavailable',
        status: HttpStatus.INTERNAL_SERVER_ERROR,
        recoverable: false,
      });
    }

    if (secrets.current) {
      if (!signature) {
        await this.webhookService.logDelivery({
          orgId,
          status: WEBHOOK_DELIVERY_STATUS.REJECTED,
          statusCode: 401,
          event,
          deliveryId,
          signatureValid: 'missing',
          rejectReason: 'signature_missing',
          requestBodySize: bodySize,
          sourceIp,
        });
        throw new AppException({
          code: 'WEBHOOK_SIGNATURE_MISSING',
          message: 'Missing X-Hub-Signature-256 header',
          status: HttpStatus.UNAUTHORIZED,
          recoverable: false,
        });
      }

      let verified = this.webhookService.verifySignature(rawBody, signature, secrets.current);
      if (!verified && secrets.previous) {
        verified = this.webhookService.verifySignature(rawBody, signature, secrets.previous);
      }

      if (!verified) {
        await this.webhookService.logDelivery({
          orgId,
          status: WEBHOOK_DELIVERY_STATUS.REJECTED,
          statusCode: 401,
          event,
          deliveryId,
          signatureValid: 'invalid',
          rejectReason: 'signature_invalid',
          requestBodySize: bodySize,
          sourceIp,
        });
        throw new AppException({
          code: 'WEBHOOK_SIGNATURE_INVALID',
          message: 'Invalid webhook signature',
          status: HttpStatus.UNAUTHORIZED,
          recoverable: false,
        });
      }

      signatureValid = 'valid';
    } else if (org.policySignatureEnforcedAt) {
      await this.webhookService.logDelivery({
        orgId,
        status: WEBHOOK_DELIVERY_STATUS.REJECTED,
        statusCode: 401,
        event,
        deliveryId,
        signatureValid: 'missing',
        rejectReason: 'signature_missing',
        requestBodySize: bodySize,
        sourceIp,
      });
      throw new AppException({
        code: 'WEBHOOK_SIGNATURE_MISSING',
        message: 'Webhook signature verification is required',
        status: HttpStatus.UNAUTHORIZED,
        recoverable: false,
      });
    } else {
      signatureValid = 'unconfigured';
      res.setHeader('X-TinyOps-Signature-Warning', 'unsigned-accepted');
    }

    if (deliveryId) {
      const isDup = await this.webhookService.isDuplicate(orgId, deliveryId);
      if (isDup) {
        await this.webhookService.logDelivery({
          orgId,
          status: WEBHOOK_DELIVERY_STATUS.DUPLICATE,
          statusCode: 200,
          event,
          deliveryId,
          signatureValid,
          requestBodySize: bodySize,
          sourceIp,
        });
        return { ok: true, processed: false, reason: 'Duplicate delivery' };
      }
      await this.webhookService.markProcessed(orgId, deliveryId);
    }

    if (event === 'ping') {
      await this.webhookService.logDelivery({
        orgId,
        status: WEBHOOK_DELIVERY_STATUS.ACCEPTED,
        statusCode: 200,
        event: 'ping',
        deliveryId,
        signatureValid,
        requestBodySize: bodySize,
        sourceIp,
      });
      return { ok: true, event: 'ping' };
    }

    if (event !== 'pull_request') {
      return { ok: true, processed: false, reason: `Ignored event: ${event}` };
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

    const deliveryRow = await this.webhookService.logDelivery({
      orgId,
      status: WEBHOOK_DELIVERY_STATUS.ACCEPTED,
      statusCode: 200,
      event,
      action,
      repo,
      prNumber,
      deliveryId,
      signatureValid,
      requestBodySize: bodySize,
      sourceIp,
      evalStatus: 'pending',
      evalMaxAttempts: 3,
    });

    if (!deliveryRow) {
      log.warn({ orgId, repo, prNumber }, 'Delivery log failed — evaluation will proceed without tracking');
    }

    if (action === 'synchronize') {
      await this.postPendingStatuses(orgId, repo, sha);
    }

    const queued = await this.evalQueueService.queueEvaluation({
      orgId,
      repo,
      prNumber,
      sha,
      deliveryId: deliveryId ?? '',
      webhookDeliveryDbId: deliveryRow?.id ?? '',
    });

    if (!queued) {
      log.warn({ orgId, repo, prNumber }, 'Queue unavailable — evaluating inline');
      try {
        await this.enforcementService.evaluatePoliciesForPR(orgId, repo, prNumber, sha);
        if (deliveryRow) {
          await this.webhookService.updateDeliveryEvalStatus(deliveryRow.id, { evalStatus: 'evaluated', evalCompletedAt: new Date() });
        }
      } catch (evalErr) {
        log.error({ err: evalErr, orgId, repo, prNumber }, 'Inline evaluation failed');
        if (deliveryRow) {
          await this.webhookService.updateDeliveryEvalStatus(deliveryRow.id, { evalStatus: 'evaluation_failed', evalLastError: evalErr instanceof Error ? evalErr.message : String(evalErr) });
        }
        await this.postErrorStatuses(orgId, repo, sha, 'Policy evaluation failed — will retry on next push');
      }
    }

    return { ok: true, processed: true };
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
      } catch (err) {
        log.error(
          { err, orgId, repo, sha, policySlug: policy.slug },
          'Failed to post pending commit status',
        );
      }
    }
  }

  private async postErrorStatuses(orgId: string, repo: string, sha: string, description: string) {
    const matchingPolicies = await this.policiesService.findByOrgAndRepo(orgId, repo);
    for (const policy of matchingPolicies) {
      try {
        await this.integrationsService.executeAction(orgId, 'github', 'set_commit_status', {
          sha,
          state: 'error',
          context: `TinyOps/${policy.slug}`,
          description,
        }, { repo });
      } catch (err) {
        log.error(
          { err, orgId, repo, sha, policySlug: policy.slug },
          'Failed to post error commit status',
        );
      }
    }
  }
}
