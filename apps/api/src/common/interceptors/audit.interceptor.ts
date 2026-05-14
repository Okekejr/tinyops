import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import type { AuthenticatedRequest } from '../../modules/auth/guards/jwt.guard';
import { AuditWriterService } from '../services/audit-writer.service';
import { logger } from '../logger';

interface AuditMeta {
  action: string;
  resourceType: string;
  getResourceId?: (body: unknown, result: unknown) => string | null;
  getResourceName?: (body: unknown, result: unknown) => string | null;
  getMetadata?: (body: unknown, result: unknown) => Record<string, unknown> | null;
}

export const AUDIT_META_KEY = 'audit_meta';

export function Audit(meta: AuditMeta): MethodDecorator {
  return (_target, _propertyKey, descriptor) => {
    Reflect.defineMetadata(AUDIT_META_KEY, meta, descriptor.value!);
    return descriptor;
  };
}

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(private readonly auditWriter: AuditWriterService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const handler = context.getHandler();
    const meta: AuditMeta | undefined = Reflect.getMetadata(
      AUDIT_META_KEY,
      handler,
    );
    if (!meta) return next.handle();

    const request = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();
    const user = request.user;
    if (!user?.orgId) return next.handle();

    const apiKeyCtx = (request as unknown as { apiKey?: { id: string; orgId: string; scope: string } }).apiKey;

    return next.handle().pipe(
      tap((result) => {
        const baseMetadata = meta.getMetadata?.(request.body, result) ?? null;
        const actorId = apiKeyCtx ? null : user.userId;
        const enrichedMetadata = apiKeyCtx
          ? { ...baseMetadata, apiKeyId: apiKeyCtx.id, apiKeyScope: apiKeyCtx.scope, source: 'mcp' }
          : baseMetadata;

        void this.auditWriter.write({
          orgId: user.orgId,
          actorId,
          action: meta.action,
          resourceType: meta.resourceType,
          resourceId:
            meta.getResourceId?.(request.body, result) ??
            (result as { id?: string })?.id ??
            null,
          resourceName:
            meta.getResourceName?.(request.body, result) ??
            (result as { name?: string })?.name ??
            null,
          metadata: enrichedMetadata,
        }).catch((err: unknown) => logger.error({ err }, 'Audit write failed'));
      }),
    );
  }
}
