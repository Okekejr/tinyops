import { Injectable, CanActivate, ExecutionContext, HttpStatus } from '@nestjs/common';
import { AppException } from '../../../common/app-exception';
import { ApiKeysService } from '../../api-keys/api-keys.service';
import { ApiKeyRateLimiter } from '../../api-keys/api-key-rate-limiter';
import { getDb, organizations } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import type { Request } from 'express';
import type { ApiKeyScope, PlanType } from '@tinyops/shared';

export interface ApiKeyAuthenticatedRequest extends Request {
  apiKey: { id: string; orgId: string; scope: ApiKeyScope; rateLimit: number | null };
  user: { userId: string; orgId: string; orgRole: string };
}

@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(
    private readonly apiKeysService: ApiKeysService,
    private readonly rateLimiter: ApiKeyRateLimiter,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ApiKeyAuthenticatedRequest>();
    const authHeader = request.headers.authorization;

    if (!authHeader?.startsWith('Bearer to_live_')) {
      throw new AppException({
        code: 'API_KEY_INVALID',
        message: 'Missing or invalid API key. Provide a valid key in the Authorization header.',
        status: HttpStatus.UNAUTHORIZED,
        recoverable: false,
      });
    }

    const key = authHeader.slice(7);
    const validated = await this.apiKeysService.validateKey(key);

    if (!validated) {
      throw new AppException({
        code: 'API_KEY_INVALID',
        message: 'API key not found. Check the key is correct.',
        status: HttpStatus.UNAUTHORIZED,
        recoverable: false,
      });
    }

    if (validated.rejected) {
      const code = validated.rejected === 'expired' ? 'API_KEY_EXPIRED' : 'API_KEY_REVOKED';
      const message = validated.rejected === 'expired'
        ? 'API key expired. Generate a new key at https://tinyops.cc/settings?tab=api'
        : 'API key has been revoked. Generate a new key at https://tinyops.cc/settings?tab=api';
      throw new AppException({ code, message, status: HttpStatus.UNAUTHORIZED, recoverable: false });
    }

    const org = await this.getOrgWithStatus(validated.orgId);
    if (org?.deletionStatus === 'pending_deletion') {
      throw new AppException({
        code: 'ORG_PENDING_DELETION',
        message: 'This organization is pending deletion. API keys are disabled.',
        status: HttpStatus.FORBIDDEN,
        recoverable: false,
      });
    }

    const orgPlan = (org?.plan ?? 'free') as PlanType;
    const rateResult = await this.rateLimiter.checkLimit(validated.id, orgPlan, validated.rateLimit);
    if (!rateResult.allowed) {
      const response = context.switchToHttp().getResponse();
      response.setHeader('Retry-After', String(rateResult.retryAfterSeconds));
      throw new AppException({
        code: 'RATE_LIMITED',
        message: `Rate limit exceeded. Wait ${rateResult.retryAfterSeconds} seconds then retry.`,
        status: HttpStatus.TOO_MANY_REQUESTS,
        recoverable: true,
        details: { retryAfterSeconds: rateResult.retryAfterSeconds, remaining: 0 },
      });
    }

    request.apiKey = validated;
    request.user = {
      userId: validated.id,
      orgId: validated.orgId,
      orgRole: this.scopeToRole(validated.scope),
    };

    return true;
  }

  private scopeToRole(scope: ApiKeyScope): string {
    switch (scope) {
      case 'admin': return 'admin';
      case 'write': return 'member';
      case 'read': return 'member';
    }
  }

  private async getOrgWithStatus(orgId: string): Promise<{ plan: string; deletionStatus: string | null } | null> {
    const db = getDb();
    const [org] = await db.select({ plan: organizations.plan, deletionStatus: organizations.deletionStatus })
      .from(organizations).where(eq(organizations.id, orgId)).limit(1);
    return org ?? null;
  }
}
