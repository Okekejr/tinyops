import { Injectable, HttpStatus } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import {
  getDb,
  dataExports,
  rules,
  auditEvents,
  executions,
  integrations,
  orgMembers,
  policies,
  approvals,
  findings,
  freezeWindows,
  packSettings,
} from '@tinyops/db';
import { eq, and, sql, desc, gt, ne, inArray, not } from 'drizzle-orm';
import { EXPORT_STATUS } from '@tinyops/shared';
import { StorageService } from '../../common/services/storage.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AppException } from '../../common/app-exception';
import { logger as rootLogger } from '../../common/logger';

const log = rootLogger.child({ service: 'ExportService' });

const VALID_INCLUDES = [
  'rules',
  'audit_logs',
  'executions',
  'team',
  'integrations',
  'settings',
  'policies',
  'approvals',
  'findings',
  'freeze_windows',
  'pack_settings',
  'webhook_deliveries',
] as const;

type ValidInclude = (typeof VALID_INCLUDES)[number];

const AVG_ROW_BYTES: Record<ValidInclude, number> = {
  rules: 2048,
  audit_logs: 512,
  executions: 1024,
  team: 256,
  integrations: 512,
  settings: 4096,
  policies: 1024,
  approvals: 768,
  findings: 512,
  freeze_windows: 256,
  pack_settings: 256,
  webhook_deliveries: 512,
};

@Injectable()
export class ExportService {
  constructor(
    @InjectQueue('data-export') private readonly exportQueue: Queue,
    private readonly storage: StorageService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async requestExport(
    orgId: string,
    userId: string,
    includes: string[],
  ): Promise<{ exportId: string; status: string }> {
    const validated = includes.filter((i): i is ValidInclude =>
      (VALID_INCLUDES as readonly string[]).includes(i),
    );
    if (validated.length === 0) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'At least one data type must be selected',
        status: HttpStatus.BAD_REQUEST,
      });
    }

    const rateLimit = await this.getRateLimitInfo(orgId);
    if (rateLimit.limited) {
      throw new AppException({
        code: 'RATE_LIMITED',
        message: `Export rate limited. Next available: ${rateLimit.nextAvailableAt}`,
        status: HttpStatus.TOO_MANY_REQUESTS,
        recoverable: true,
        recoveryHint: `Your organization has already exported today. Try again after ${rateLimit.nextAvailableAt}.`,
      });
    }

    const db = getDb();

    let record: { id: string };
    try {
      [record] = await db
        .insert(dataExports)
        .values({
          orgId,
          requestedBy: userId,
          status: 'pending',
          includes: validated,
        })
        .returning({ id: dataExports.id });
    } catch (err: unknown) {
      if (err instanceof Error && err.message.includes('idx_data_exports_active_per_org')) {
        const [existing] = await db
          .select({ id: dataExports.id, status: dataExports.status })
          .from(dataExports)
          .where(and(eq(dataExports.orgId, orgId), inArray(dataExports.status, ['pending', 'processing'])))
          .limit(1);

        if (existing) {
          return { exportId: existing.id, status: existing.status };
        }

        throw new AppException({
          code: 'RATE_LIMITED',
          message: 'An export is already in progress for this organization',
          status: HttpStatus.TOO_MANY_REQUESTS,
          recoverable: true,
        });
      }
      throw err;
    }

    await this.exportQueue.add(
      'generate-export',
      { exportId: record.id, orgId, includes: validated },
      { attempts: 2, backoff: { type: 'exponential', delay: 30000 } },
    );

    return { exportId: record.id, status: 'pending' };
  }

  async getExportStatus(orgId: string, exportId: string) {
    const db = getDb();
    const [record] = await db
      .select({
        status: dataExports.status,
        progress: dataExports.progress,
        currentStep: dataExports.currentStep,
        fileName: dataExports.fileName,
        fileSize: dataExports.fileSize,
        expiresAt: dataExports.expiresAt,
        error: dataExports.error,
      })
      .from(dataExports)
      .where(and(eq(dataExports.id, exportId), eq(dataExports.orgId, orgId)))
      .limit(1);

    if (!record) {
      throw new AppException({
        code: 'NOT_FOUND',
        message: 'Export not found',
        status: HttpStatus.NOT_FOUND,
        recoverable: false,
      });
    }

    return {
      status: record.status,
      progress: record.progress,
      currentStep: record.currentStep,
      fileName: record.fileName,
      fileSize: record.fileSize ? Number(record.fileSize) : null,
      expiresAt: record.expiresAt?.toISOString() ?? null,
      error: record.error,
    };
  }

  async getDownloadUrl(orgId: string, exportId: string) {
    const db = getDb();
    const [record] = await db
      .select({
        status: dataExports.status,
        fileKey: dataExports.fileKey,
        fileName: dataExports.fileName,
        expiresAt: dataExports.expiresAt,
      })
      .from(dataExports)
      .where(and(eq(dataExports.id, exportId), eq(dataExports.orgId, orgId)))
      .limit(1);

    if (!record || !record.fileKey) {
      throw new AppException({
        code: 'NOT_FOUND',
        message: 'Export not found',
        status: HttpStatus.NOT_FOUND,
        recoverable: false,
      });
    }

    if (record.status === 'expired' || (record.expiresAt && record.expiresAt < new Date())) {
      throw new AppException({
        code: 'GONE',
        message: 'This export has expired. Request a new export.',
        status: HttpStatus.GONE,
        recoverable: true,
      });
    }

    if (record.status !== 'ready') {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Export is not ready for download',
        status: HttpStatus.BAD_REQUEST,
        recoverable: false,
      });
    }

    const url = await this.storage.generateDownloadUrl(record.fileKey, 3600);

    return {
      url,
      fileName: record.fileName ?? 'export.zip',
      expiresAt: record.expiresAt?.toISOString() ?? '',
    };
  }

  async getExportHistory(orgId: string) {
    const db = getDb();
    const rows = await db
      .select({
        id: dataExports.id,
        status: dataExports.status,
        includes: dataExports.includes,
        fileSize: dataExports.fileSize,
        fileName: dataExports.fileName,
        expiresAt: dataExports.expiresAt,
        createdAt: dataExports.createdAt,
        completedAt: dataExports.completedAt,
      })
      .from(dataExports)
      .where(eq(dataExports.orgId, orgId))
      .orderBy(desc(dataExports.createdAt))
      .limit(5);

    return {
      exports: rows.map((r) => ({
        id: r.id,
        status: r.status,
        includes: r.includes as string[],
        fileSize: r.fileSize ? Number(r.fileSize) : null,
        fileName: r.fileName,
        expiresAt: r.expiresAt?.toISOString() ?? null,
        createdAt: r.createdAt?.toISOString() ?? '',
        completedAt: r.completedAt?.toISOString() ?? null,
      })),
    };
  }

  async getRateLimitInfo(orgId: string): Promise<{
    limited: boolean;
    nextAvailableAt: string | null;
  }> {
    const db = getDb();
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

    const [recent] = await db
      .select({ createdAt: dataExports.createdAt })
      .from(dataExports)
      .where(
        and(
          eq(dataExports.orgId, orgId),
          gt(dataExports.createdAt, twentyFourHoursAgo),
          not(inArray(dataExports.status, [EXPORT_STATUS.FAILED, EXPORT_STATUS.EXPIRED, EXPORT_STATUS.CANCELLED])),
        ),
      )
      .orderBy(desc(dataExports.createdAt))
      .limit(1);

    if (!recent) return { limited: false, nextAvailableAt: null };

    const nextAvailable = new Date(recent.createdAt!.getTime() + 24 * 60 * 60 * 1000);
    if (nextAvailable <= new Date()) return { limited: false, nextAvailableAt: null };

    return { limited: true, nextAvailableAt: nextAvailable.toISOString() };
  }

  private previewCountCache = new Map<string, { result: any; cachedAt: number }>();
  private static readonly PREVIEW_CACHE_TTL_MS = 60_000;
  private static readonly MAX_PREVIEW_CACHE_SIZE = 200;

  async getExportPreview(orgId: string) {
    const cached = this.previewCountCache.get(orgId);
    if (cached && Date.now() - cached.cachedAt < ExportService.PREVIEW_CACHE_TTL_MS) {
      return cached.result;
    }

    const db = getDb();

    const countQuery = (table: any) => db.select({ count: sql<number>`count(*)` }).from(table).where(eq(table.orgId, orgId));
    const [
      [ruleCount], [auditCount], [execCount], [teamCount], [intCount],
      [policyCount], [approvalCount], [findingCount], [freezeCount], [packCount],
    ] = await Promise.all([
      countQuery(rules), countQuery(auditEvents), countQuery(executions),
      countQuery(orgMembers), countQuery(integrations), countQuery(policies),
      countQuery(approvals), countQuery(findings), countQuery(freezeWindows),
      countQuery(packSettings),
    ]);

    const result = {
      items: [
        { key: 'rules', label: 'Rules & configurations', count: Number(ruleCount?.count ?? 0), estimatedSize: Number(ruleCount?.count ?? 0) * AVG_ROW_BYTES.rules },
        { key: 'audit_logs', label: 'Audit logs', count: Math.min(Number(auditCount?.count ?? 0), 10000), estimatedSize: Math.min(Number(auditCount?.count ?? 0), 10000) * AVG_ROW_BYTES.audit_logs },
        { key: 'executions', label: 'Execution history (last 90 days)', count: Math.min(Number(execCount?.count ?? 0), 50000), estimatedSize: Math.min(Number(execCount?.count ?? 0), 50000) * AVG_ROW_BYTES.executions },
        { key: 'team', label: 'Team members & roles', count: Number(teamCount?.count ?? 0), estimatedSize: Number(teamCount?.count ?? 0) * AVG_ROW_BYTES.team },
        { key: 'integrations', label: 'Integrations (no credentials)', count: Number(intCount?.count ?? 0), estimatedSize: Number(intCount?.count ?? 0) * AVG_ROW_BYTES.integrations },
        { key: 'settings', label: 'Organization settings', count: 1, estimatedSize: AVG_ROW_BYTES.settings },
        { key: 'policies', label: 'Policies & evaluations', count: Number(policyCount?.count ?? 0), estimatedSize: Number(policyCount?.count ?? 0) * AVG_ROW_BYTES.policies },
        { key: 'approvals', label: 'Approval history', count: Number(approvalCount?.count ?? 0), estimatedSize: Number(approvalCount?.count ?? 0) * AVG_ROW_BYTES.approvals },
        { key: 'findings', label: 'PR health findings', count: Number(findingCount?.count ?? 0), estimatedSize: Number(findingCount?.count ?? 0) * AVG_ROW_BYTES.findings },
        { key: 'freeze_windows', label: 'Deploy freeze windows', count: Number(freezeCount?.count ?? 0), estimatedSize: Number(freezeCount?.count ?? 0) * AVG_ROW_BYTES.freeze_windows },
        { key: 'pack_settings', label: 'Rule pack settings', count: Number(packCount?.count ?? 0), estimatedSize: Number(packCount?.count ?? 0) * AVG_ROW_BYTES.pack_settings },
      ],
    };

    this.previewCountCache.set(orgId, { result, cachedAt: Date.now() });
    if (this.previewCountCache.size > ExportService.MAX_PREVIEW_CACHE_SIZE) {
      const evictCount = Math.floor(ExportService.MAX_PREVIEW_CACHE_SIZE * 0.2);
      const iterator = this.previewCountCache.keys();
      for (let i = 0; i < evictCount; i++) {
        const { value, done } = iterator.next();
        if (done) break;
        this.previewCountCache.delete(value);
      }
    }

    return result;
  }

  async cancelExport(orgId: string, exportId: string) {
    const db = getDb();
    const [updated] = await db
      .update(dataExports)
      .set({ status: EXPORT_STATUS.CANCELLED, error: 'Cancelled by user' })
      .where(
        and(
          eq(dataExports.id, exportId),
          eq(dataExports.orgId, orgId),
          inArray(dataExports.status, [EXPORT_STATUS.PENDING, EXPORT_STATUS.PROCESSING]),
        ),
      )
      .returning({ id: dataExports.id });

    if (!updated) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Export cannot be cancelled',
        status: HttpStatus.BAD_REQUEST,
        recoverable: false,
      });
    }

    return { success: true };
  }
}
