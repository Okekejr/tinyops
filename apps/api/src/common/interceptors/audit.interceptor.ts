import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import { getDb, auditEvents } from '@tinyops/db';
import type { AuthenticatedRequest } from '../../modules/auth/guards/jwt.guard';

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

    return next.handle().pipe(
      tap(async (result) => {
        try {
          const db = getDb();
          await db.insert(auditEvents).values({
            orgId: user.orgId,
            actorId: user.userId,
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
            metadata: meta.getMetadata?.(request.body, result) ?? null,
          });
        } catch (error) {
          console.warn('Audit write failed:', (error as Error).message);
        }
      }),
    );
  }
}
