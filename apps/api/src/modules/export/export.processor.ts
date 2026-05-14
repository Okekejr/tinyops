import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import archiver from 'archiver';
import { PassThrough } from 'node:stream';
import {
  getDb,
  dataExports,
  organizations,
  rules,
  auditEvents,
  executions,
  integrations,
  orgMembers,
  users,
  policies,
  policyEvaluations,
  approvals,
  approvalResponses,
  findings,
  freezeWindows,
  packSettings,
  webhookDeliveries,
} from '@tinyops/db';
import { eq, and, desc, gte, sql, ne, inArray } from 'drizzle-orm';
import { EXPORT_STATUS } from '@tinyops/shared';
import { StorageService } from '../../common/services/storage.service';
import { NotificationsService } from '../notifications/notifications.service';
import { appConfig } from '../../common/app-config';
import { logger as rootLogger } from '../../common/logger';
import { QUEUE_NAMES } from '../../common/queue-config';

const log = rootLogger.child({ service: 'ExportProcessor' });

const BATCH_SIZE = 1000;
const EXPORT_BATCH_SIZE = 10_000;
const EXPORT_TEAM_LIMIT = 10_000;
const EXPORT_INTEGRATIONS_LIMIT = 1_000;
const EXPORT_RESPONSES_LIMIT = 10_000;

interface TruncationInfo {
  section: string;
  exported: number;
  total: number;
}

interface ExportJobData {
  exportId: string;
  orgId: string;
  includes: string[];
}

@Processor(QUEUE_NAMES.DATA_EXPORT, { concurrency: 1, lockDuration: 1_800_000 })
export class ExportProcessor extends WorkerHost {
  constructor(
    private readonly storage: StorageService,
    private readonly notificationsService: NotificationsService,
  ) {
    super();
  }

  async process(job: Job<ExportJobData>): Promise<void> {
    const { exportId, orgId, includes } = job.data;
    const db = getDb();

    const [org] = await db
      .select({ name: organizations.name, slug: organizations.slug })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    if (!org) {
      await this.markFailed(exportId, 'Organization no longer exists');
      return;
    }

    await db
      .update(dataExports)
      .set({ status: EXPORT_STATUS.PROCESSING })
      .where(eq(dataExports.id, exportId));

    const archive = archiver('zip', { zlib: { level: 6 } });
    const passThrough = new PassThrough();
    archive.pipe(passThrough);

    const fileKey = `exports/${orgId}/${exportId}.zip`;
    const uploadPromise = this.storage.uploadStream(fileKey, passThrough, 'application/zip')
      .catch(async (err) => {
        const cancelled = await this.isCancelled(exportId).catch(() => false);
        if (cancelled) {
          log.debug({ err, exportId }, 'Upload stream rejected during cancellation');
        } else {
          log.error({ err, exportId, fileKey }, 'R2 upload stream failed — export will not be downloadable');
        }
      });

    const fileSizes: Record<string, number> = {};
    const truncations: TruncationInfo[] = [];
    let totalProgress = 0;
    const progressStep = Math.floor(100 / includes.length);

    try {
      for (const dataType of includes) {
        const cancelled = await this.isCancelled(exportId);
        if (cancelled) {
          log.info({ exportId }, 'Export cancelled by user');
          archive.abort();
          return;
        }

        const result = await this.collectDataType(orgId, dataType);
        if (result) {
          for (const file of result.files) {
            archive.append(file.content, { name: file.name });
            fileSizes[file.name] = Buffer.byteLength(file.content, 'utf8');
          }
          if (result.truncation) {
            truncations.push(result.truncation);
          }
        }

        totalProgress = Math.min(totalProgress + progressStep, 95);
        await db
          .update(dataExports)
          .set({ progress: totalProgress, currentStep: `${dataType}:${result?.count ?? 0}` })
          .where(eq(dataExports.id, exportId));

        await job.updateProgress(totalProgress);
      }

      const manifest = this.generateManifest(org.name, includes, fileSizes, truncations);
      archive.append(manifest, { name: 'manifest.json' });

      const readme = this.generateReadme(org.name, truncations);
      archive.append(readme, { name: 'README.txt' });

      await archive.finalize();
      await uploadPromise;

      const fileSize = await this.storage.getObjectSize(fileKey);
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
      const fileName = `tinyops-${org.slug}-${now.toISOString().slice(0, 10)}.zip`;

      const [marked] = await db
        .update(dataExports)
        .set({
          status: EXPORT_STATUS.READY,
          progress: 100,
          currentStep: null,
          fileKey,
          fileSize,
          fileName,
          expiresAt,
          completedAt: now,
        })
        .where(and(
          eq(dataExports.id, exportId),
          ne(dataExports.status, EXPORT_STATUS.CANCELLED),
        ))
        .returning({ id: dataExports.id });

      if (!marked) {
        log.info({ exportId }, 'Export was cancelled during finalization — cleaning up file');
        await this.storage.deleteObject(fileKey);
        return;
      }

      const [requester] = await db
        .select({ userId: dataExports.requestedBy })
        .from(dataExports)
        .where(eq(dataExports.id, exportId))
        .limit(1);

      if (requester) {
        const [user] = await db
          .select({ email: users.email })
          .from(users)
          .where(eq(users.id, requester.userId))
          .limit(1);

        await this.notificationsService.notify({
          orgId,
          category: 'team_updates',
          title: 'Your data export is ready',
          body: `Your export for ${org.name} is ready to download. The link expires on ${expiresAt.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}.`,
          actionUrl: `${appConfig.frontendUrl}/settings?tab=danger&export=${exportId}`,
          resourceType: 'export',
          resourceId: exportId,
          severity: 'success',
          recipients: [{ userId: requester.userId, email: user?.email ?? '', role: 'member', reason: 'requester' }],
          emailTemplateId: 'export-ready',
          emailSubject: 'Your TinyOps data export is ready',
          emailData: {
            orgName: org.name,
            fileName,
            fileSize: this.formatBytes(fileSize),
            downloadUrl: `${appConfig.frontendUrl}/settings?tab=danger&export=${exportId}`,
            expiresAt: expiresAt.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }),
          },
        });
      }

      log.info({ exportId, orgId, fileSize, fileName }, 'Export completed');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      log.error({ err, exportId, orgId }, 'Export failed');

      await this.markFailed(exportId, message);

      try {
        await this.storage.deleteObject(fileKey);
      } catch {
        log.warn({ exportId, fileKey }, 'Failed to clean up partial export file');
      }

      const [requester] = await db
        .select({ userId: dataExports.requestedBy })
        .from(dataExports)
        .where(eq(dataExports.id, exportId))
        .limit(1);

      if (requester) {
        const [user] = await db
          .select({ email: users.email })
          .from(users)
          .where(eq(users.id, requester.userId))
          .limit(1);

        await this.notificationsService.notify({
          orgId,
          category: 'team_updates',
          title: 'Data export failed',
          body: 'We encountered an issue while generating your export. This does not count against your daily limit.',
          actionUrl: `${appConfig.frontendUrl}/settings?tab=danger`,
          resourceType: 'export',
          resourceId: exportId,
          severity: 'danger',
          recipients: [{ userId: requester.userId, email: user?.email ?? '', role: 'member', reason: 'requester' }],
          emailTemplateId: 'export-failed',
          emailSubject: 'Your TinyOps data export could not be completed',
          emailData: { orgName: org.name },
        });
      }
    }
  }

  private async isCancelled(exportId: string): Promise<boolean> {
    const db = getDb();
    const [record] = await db
      .select({ status: dataExports.status })
      .from(dataExports)
      .where(eq(dataExports.id, exportId))
      .limit(1);
    return record?.status === EXPORT_STATUS.CANCELLED;
  }

  private async markFailed(exportId: string, error: string) {
    const db = getDb();
    await db
      .update(dataExports)
      .set({ status: EXPORT_STATUS.FAILED, error: error.slice(0, 500) })
      .where(and(
        eq(dataExports.id, exportId),
        ne(dataExports.status, EXPORT_STATUS.CANCELLED),
      ));
  }

  private async collectDataType(orgId: string, dataType: string): Promise<{ files: Array<{ name: string; content: string }>; count: number; truncation?: TruncationInfo } | null> {
    switch (dataType) {
      case 'rules': return this.collectRules(orgId);
      case 'audit_logs': return this.collectAuditLogs(orgId);
      case 'executions': return this.collectExecutions(orgId);
      case 'team': return this.collectTeam(orgId);
      case 'integrations': return this.collectIntegrations(orgId);
      case 'settings': return this.collectSettings(orgId);
      case 'policies': return this.collectPolicies(orgId);
      case 'approvals': return this.collectApprovals(orgId);
      case 'findings': return this.collectFindings(orgId);
      case 'freeze_windows': return this.collectFreezeWindows(orgId);
      case 'pack_settings': return this.collectPackSettings(orgId);
      case 'webhook_deliveries': return this.collectWebhookDeliveries(orgId);
      default: return null;
    }
  }

  private async collectRules(orgId: string) {
    const db = getDb();
    const rows = await db
      .select({
        id: rules.id,
        name: rules.name,
        description: rules.description,
        yamlSource: rules.yamlSource,
        enabled: rules.enabled,
        mode: rules.mode,
        triggerType: rules.triggerType,
        triggerConfig: rules.triggerConfig,
        conditionConfig: rules.conditionConfig,
        actionConfig: rules.actionConfig,
        createdAt: rules.createdAt,
        updatedAt: rules.updatedAt,
      })
      .from(rules)
      .where(eq(rules.orgId, orgId))
      .orderBy(rules.createdAt)
      .limit(EXPORT_BATCH_SIZE);

    let truncation: TruncationInfo | undefined;
    if (rows.length === EXPORT_BATCH_SIZE) {
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(rules)
        .where(eq(rules.orgId, orgId));
      if (count > EXPORT_BATCH_SIZE) {
        truncation = { section: 'rules', exported: EXPORT_BATCH_SIZE, total: count };
      }
    }

    return { files: [{ name: 'rules/rules.json', content: JSON.stringify(rows, null, 2) }], count: rows.length, truncation };
  }

  private async collectAuditLogs(orgId: string) {
    const db = getDb();
    const files: Array<{ name: string; content: string }> = [];
    let totalCount = 0;
    let offset = 0;
    let batchNum = 1;

    while (offset < 10000) {
      const batch = await db
        .select({
          id: auditEvents.id,
          action: auditEvents.action,
          actorId: auditEvents.actorId,
          resourceType: auditEvents.resourceType,
          resourceId: auditEvents.resourceId,
          resourceName: auditEvents.resourceName,
          metadata: auditEvents.metadata,
          createdAt: auditEvents.createdAt,
        })
        .from(auditEvents)
        .where(eq(auditEvents.orgId, orgId))
        .orderBy(desc(auditEvents.createdAt))
        .limit(BATCH_SIZE)
        .offset(offset);

      if (batch.length === 0) break;
      totalCount += batch.length;
      files.push({
        name: `audit-logs/batch-${String(batchNum).padStart(3, '0')}.json`,
        content: JSON.stringify(batch, null, 2),
      });
      offset += BATCH_SIZE;
      batchNum++;
    }

    return { files, count: totalCount };
  }

  private async collectExecutions(orgId: string) {
    const db = getDb();
    const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    const files: Array<{ name: string; content: string }> = [];
    let totalCount = 0;
    let offset = 0;
    let batchNum = 1;

    while (offset < 50000) {
      const batch = await db
        .select({
          id: executions.id,
          ruleId: executions.ruleId,
          status: executions.status,
          mode: executions.mode,
          triggerData: executions.triggerData,
          conditionResult: executions.conditionResult,
          actionResult: executions.actionResult,
          error: executions.error,
          durationMs: executions.durationMs,
          startedAt: executions.startedAt,
          completedAt: executions.completedAt,
        })
        .from(executions)
        .where(and(eq(executions.orgId, orgId), gte(executions.startedAt, ninetyDaysAgo)))
        .orderBy(desc(executions.startedAt))
        .limit(BATCH_SIZE)
        .offset(offset);

      if (batch.length === 0) break;
      totalCount += batch.length;
      files.push({
        name: `executions/batch-${String(batchNum).padStart(3, '0')}.json`,
        content: JSON.stringify(batch, null, 2),
      });
      offset += BATCH_SIZE;
      batchNum++;
    }

    return { files, count: totalCount };
  }

  private async collectTeam(orgId: string) {
    const db = getDb();
    const rows = await db
      .select({
        name: users.name,
        email: users.email,
        role: orgMembers.role,
        joinedAt: orgMembers.createdAt,
      })
      .from(orgMembers)
      .innerJoin(users, eq(orgMembers.userId, users.id))
      .where(eq(orgMembers.orgId, orgId))
      .orderBy(orgMembers.createdAt)
      .limit(EXPORT_TEAM_LIMIT);

    let truncation: TruncationInfo | undefined;
    if (rows.length === EXPORT_TEAM_LIMIT) {
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(orgMembers)
        .where(eq(orgMembers.orgId, orgId));
      if (count > EXPORT_TEAM_LIMIT) {
        truncation = { section: 'team', exported: EXPORT_TEAM_LIMIT, total: count };
      }
    }

    return { files: [{ name: 'team/members.json', content: JSON.stringify(rows, null, 2) }], count: rows.length, truncation };
  }

  private async collectIntegrations(orgId: string) {
    const db = getDb();
    const rows = await db
      .select({
        id: integrations.id,
        provider: integrations.provider,
        status: integrations.status,
        createdAt: integrations.createdAt,
        updatedAt: integrations.updatedAt,
      })
      .from(integrations)
      .where(eq(integrations.orgId, orgId))
      .orderBy(integrations.createdAt)
      .limit(EXPORT_INTEGRATIONS_LIMIT);

    let truncation: TruncationInfo | undefined;
    if (rows.length === EXPORT_INTEGRATIONS_LIMIT) {
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(integrations)
        .where(eq(integrations.orgId, orgId));
      if (count > EXPORT_INTEGRATIONS_LIMIT) {
        truncation = { section: 'integrations', exported: EXPORT_INTEGRATIONS_LIMIT, total: count };
      }
    }

    return { files: [{ name: 'integrations/integrations.json', content: JSON.stringify(rows, null, 2) }], count: rows.length, truncation };
  }

  private async collectSettings(orgId: string) {
    const db = getDb();
    const [org] = await db
      .select({
        name: organizations.name,
        slug: organizations.slug,
        plan: organizations.plan,
        timezone: organizations.timezone,
        approvalSettings: organizations.approvalSettings,
        notificationPreferences: organizations.notificationPreferences,
        policyAlertConfig: organizations.policyAlertConfig,
        createdAt: organizations.createdAt,
      })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    return { files: [{ name: 'settings/organization.json', content: JSON.stringify(org ?? {}, null, 2) }], count: 1 };
  }

  private async collectPolicies(orgId: string) {
    const db = getDb();
    const policyRows = await db
      .select()
      .from(policies)
      .where(eq(policies.orgId, orgId))
      .orderBy(policies.createdAt)
      .limit(EXPORT_BATCH_SIZE);

    let truncation: TruncationInfo | undefined;
    if (policyRows.length === EXPORT_BATCH_SIZE) {
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(policies)
        .where(eq(policies.orgId, orgId));
      if (count > EXPORT_BATCH_SIZE) {
        truncation = { section: 'policies', exported: EXPORT_BATCH_SIZE, total: count };
      }
    }

    const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    const evalRows = await db
      .select()
      .from(policyEvaluations)
      .where(and(eq(policyEvaluations.orgId, orgId), gte(policyEvaluations.evaluatedAt, ninetyDaysAgo)))
      .limit(10000);

    return {
      files: [
        { name: 'policies/policies.json', content: JSON.stringify(policyRows, null, 2) },
        { name: 'policies/evaluations.json', content: JSON.stringify(evalRows, null, 2) },
      ],
      count: policyRows.length,
      truncation,
    };
  }

  private async collectApprovals(orgId: string) {
    const db = getDb();

    const allApprovals = await db
      .select()
      .from(approvals)
      .where(eq(approvals.orgId, orgId))
      .orderBy(approvals.createdAt)
      .limit(EXPORT_BATCH_SIZE);

    let truncation: TruncationInfo | undefined;
    if (allApprovals.length === EXPORT_BATCH_SIZE) {
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(approvals)
        .where(eq(approvals.orgId, orgId));
      if (count > EXPORT_BATCH_SIZE) {
        truncation = { section: 'approvals', exported: EXPORT_BATCH_SIZE, total: count };
      }
    }

    const approvalIds = allApprovals.map((a) => a.id);
    const allResponses: typeof approvalResponses.$inferSelect[] = [];
    let responseTruncated = false;

    for (let i = 0; i < approvalIds.length; i += 1000) {
      if (allResponses.length >= EXPORT_RESPONSES_LIMIT) {
        responseTruncated = true;
        break;
      }
      const batchIds = approvalIds.slice(i, i + 1000);
      const remaining = EXPORT_RESPONSES_LIMIT - allResponses.length;
      const responseBatch = await db
        .select()
        .from(approvalResponses)
        .where(inArray(approvalResponses.approvalId, batchIds))
        .orderBy(approvalResponses.createdAt)
        .limit(remaining);
      allResponses.push(...responseBatch);
    }

    let effectiveTruncation = truncation;
    if (responseTruncated) {
      effectiveTruncation = {
        section: 'approval_responses',
        exported: allResponses.length,
        total: allResponses.length,
      };
    }

    return {
      files: [
        { name: 'approvals/approvals.json', content: JSON.stringify(allApprovals, null, 2) },
        { name: 'approvals/responses.json', content: JSON.stringify(allResponses, null, 2) },
      ],
      count: allApprovals.length,
      truncation: effectiveTruncation,
    };
  }

  private async collectFindings(orgId: string) {
    const db = getDb();
    const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    const rows = await db
      .select()
      .from(findings)
      .where(and(eq(findings.orgId, orgId), gte(findings.firstDetectedAt, ninetyDaysAgo)))
      .limit(10000);

    return { files: [{ name: 'findings/pr-health-findings.json', content: JSON.stringify(rows, null, 2) }], count: rows.length };
  }

  private async collectFreezeWindows(orgId: string) {
    const db = getDb();
    const rows = await db
      .select()
      .from(freezeWindows)
      .where(eq(freezeWindows.orgId, orgId))
      .orderBy(desc(freezeWindows.createdAt))
      .limit(EXPORT_BATCH_SIZE);

    let truncation: TruncationInfo | undefined;
    if (rows.length === EXPORT_BATCH_SIZE) {
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(freezeWindows)
        .where(eq(freezeWindows.orgId, orgId));
      if (count > EXPORT_BATCH_SIZE) {
        truncation = { section: 'freeze-windows', exported: EXPORT_BATCH_SIZE, total: count };
      }
    }

    return { files: [{ name: 'freeze-windows/freeze-windows.json', content: JSON.stringify(rows, null, 2) }], count: rows.length, truncation };
  }

  private async collectPackSettings(orgId: string) {
    const db = getDb();
    const rows = await db
      .select()
      .from(packSettings)
      .where(eq(packSettings.orgId, orgId))
      .limit(100);

    return { files: [{ name: 'pack-settings/pack-settings.json', content: JSON.stringify(rows, null, 2) }], count: rows.length };
  }

  private async collectWebhookDeliveries(orgId: string) {
    const db = getDb();
    const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    const rows = await db
      .select({
        id: webhookDeliveries.id,
        ruleId: webhookDeliveries.ruleId,
        status: webhookDeliveries.status,
        statusCode: webhookDeliveries.statusCode,
        requestBodySize: webhookDeliveries.requestBodySize,
        sourceIp: webhookDeliveries.sourceIp,
        rejectReason: webhookDeliveries.rejectReason,
        executionId: webhookDeliveries.executionId,
        receivedAt: webhookDeliveries.receivedAt,
      })
      .from(webhookDeliveries)
      .where(
        and(
          sql`${webhookDeliveries.ruleId} IN (SELECT id FROM rules WHERE org_id = ${orgId})`,
          gte(webhookDeliveries.receivedAt, ninetyDaysAgo),
        ),
      )
      .limit(10000);

    return { files: [{ name: 'webhook-deliveries/deliveries.json', content: JSON.stringify(rows, null, 2) }], count: rows.length };
  }

  private generateManifest(orgName: string, includes: string[], fileSizes: Record<string, number>, truncations: TruncationInfo[]): string {
    return JSON.stringify({
      version: '1.0',
      generatedAt: new Date().toISOString(),
      organization: orgName,
      includes,
      files: fileSizes,
      complete: truncations.length === 0,
      truncations: truncations.length > 0 ? truncations : undefined,
      notes: {
        credentials: 'Integration credentials are excluded for security.',
        audit_logs: 'Limited to the 10,000 most recent events.',
        executions: 'Limited to the last 90 days (max 50,000 records).',
        policies: 'Policy evaluations limited to the last 90 days.',
        findings: 'PR health findings limited to the last 90 days.',
        webhook_deliveries: 'Webhook deliveries limited to the last 90 days.',
      },
    }, null, 2);
  }

  private generateReadme(orgName: string, truncations: TruncationInfo[]): string {
    let content = `TinyOps Data Export — ${orgName}
Generated: ${new Date().toISOString()}

This archive contains your organization's data from TinyOps.

Contents:
- rules/rules.json — All rules with configurations
- audit-logs/ — Audit trail events (up to 10,000, in batches)
- executions/ — Rule execution history (last 90 days, in batches)
- team/members.json — Team members with roles
- integrations/integrations.json — Integration configs (no credentials)
- settings/organization.json — Organization settings
- policies/ — Policies and evaluations (last 90 days)
- approvals/ — Approval requests and individual responses
- findings/ — PR health findings (last 90 days)
- freeze-windows/ — Deploy freeze windows
- pack-settings/ — Rule pack configurations
- webhook-deliveries/ — Webhook delivery history (last 90 days)
- manifest.json — Archive metadata

Notes:
- Integration credentials (API keys, tokens) are excluded for security.
- This format is designed for data portability and compliance. You can keep it as a
  backup, use it for auditing, or import specific files into spreadsheet or analytics tools.
- For questions, contact hello@tinyops.cc
`;

    if (truncations.length > 0) {
      content += `\nData Limitations:\nThe following sections were truncated due to volume:\n`;
      for (const t of truncations) {
        content += `- ${t.section}: Exported ${t.exported.toLocaleString()} of ${t.total.toLocaleString()} total records\n`;
      }
      content += `\nContact support for a complete data export if needed.\n`;
    }

    return content;
  }

  private formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
}
