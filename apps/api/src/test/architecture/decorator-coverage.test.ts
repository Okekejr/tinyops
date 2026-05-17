import { describe, it, expect } from 'vitest';
import 'reflect-metadata';
import { AUDIT_META_KEY } from '../../common/interceptors/audit.interceptor';
import { ROLES_KEY } from '../../modules/auth/decorators/roles.decorator';

import { PoliciesController } from '../../modules/policies/policies.controller';
import { RulesController } from '../../modules/rules/rules.controller';
import { SchedulesController } from '../../modules/schedules/schedules.controller';
import { BillingController } from '../../modules/billing/billing.controller';
import { TeamController } from '../../modules/team/team.controller';
import { OrganizationsController } from '../../modules/organizations/organizations.controller';
import { ApprovalsController } from '../../modules/approvals/approvals.controller';
import { DeploySafetyController } from '../../modules/deploy-safety/deploy-safety.controller';
import { ExportController } from '../../modules/export/export.controller';
import { PacksController } from '../../modules/packs/packs.controller';
import { NotificationsController } from '../../modules/notifications/notifications.controller';
import { PolicyWebhookSettingsController } from '../../modules/policies/policy-webhook-settings.controller';
import { IntegrationsController } from '../../modules/integrations/integrations.controller';
import { AuthController } from '../../modules/auth/auth.controller';
import { ExecutionsController } from '../../modules/executions/executions.controller';
import { OverridesController } from '../../modules/policies/overrides.controller';

const MUTATING_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'];

// Pre-existing gaps (tracked in #370 follow-up) — adding a new endpoint requires decorator OR adding to this set
const AUDIT_EXCEPTIONS = new Set([
  'AuthController.updateProfile',
  'AuthController.invalidateSessions',
  'AuthController.revokeSession',
  'PoliciesController.validateConditions',
  'PoliciesController.testEvaluate',
  'PoliciesController.hardenAllPolicies',
  'ExecutionsController.cancelExecution',
  'OverridesController.requestOverride',
  'SchedulesController.endFreezeWindowEarly', // service-level audit via auditWriter
  'SchedulesController.upsertBusinessHours',
  'SchedulesController.simulateBusinessHours',
  'SchedulesController.setTimezone',
  'RulesController.updateRateLimit',
  'RulesController.rotateSecret',
  'RulesController.setHmac',
  'RulesController.retryScheduler',
  'RulesController.testWebhook',
  'RulesController.test',
  'RulesController.prioritizeRules',
  'RulesController.restoreDowngraded',
  'BillingController.createCheckout',
  'BillingController.createPortal',
  'BillingController.handleWebhook',
  'BillingController.refreshPlan',
  'BillingController.syncBillingWithStripe',
  'BillingController.startBillingReconciliation',
  'BillingController.fixBillingReconciliation',
  'BillingController.resolveReconciliationMismatch',
  'BillingController.markDowngradeNotified',
  'BillingController.restoreRules',
  'BillingController.trackEvent',
  'BillingController.trackEvents',
  'ApprovalsController.resendNotification',
  'TeamController.sendInvitation',
  'TeamController.acceptInvitation',
  'TeamController.revokeInvitation',
  'TeamController.resendInvitation',
  'TeamController.removeMember',
  'TeamController.changeRole',
  'TeamController.transferOwnership',
  'TeamController.updateApprovalSettings',
  'OrganizationsController.getAvatarUploadUrl',
  'ApprovalsController.requestApproval',
  'ApprovalsController.approve',
  'ApprovalsController.deny',
  'ApprovalsController.cancel',
  'ApprovalsController.retry',
  'DeploySafetyController.updateConfig',
  'DeploySafetyController.triggerRollback',
  'DeploySafetyController.testHealth',
  'ExportController.requestExport',
  'ExportController.cancelExport',
  'IntegrationsController.forceCheckHealth',
  'IntegrationsController.invalidateScanCache',
  'IntegrationsController.cancelScan',
  'IntegrationsController.connect',
  'IntegrationsController.disconnect',
  'NotificationsController.updatePreference',
  'NotificationsController.markAllRead',
  'NotificationsController.markRead',
  'NotificationsController.markCategoryRead',
  'NotificationsController.sendTestNotification',
  'NotificationsController.sendTestSlackNotification',
  'NotificationsController.sendTestDigest',
  'NotificationsController.sendTestTrigger',
  'NotificationsController.updateQuietHours',
  'NotificationsController.undoPreferenceChange',
  'NotificationsController.revokeUnsubscribeToken',
  'PolicyWebhookSettingsController.testPing',
  'PolicyWebhookSettingsController.updateAlertConfig',
]);

// Pre-existing gaps — adding a new endpoint requires @Roles OR adding to this set
const ROLES_EXCEPTIONS = new Set([
  'AuthController.updateProfile',
  'AuthController.invalidateSessions',
  'AuthController.revokeSession',
  'PoliciesController.create',
  'PoliciesController.activate',
  'PoliciesController.deactivate',
  'PoliciesController.update',
  'PoliciesController.validateConditions',
  'PoliciesController.testEvaluate',
  'PoliciesController.resetCircuitBreaker',
  'PoliciesController.bulkAction',
  'ExecutionsController.cancelExecution',
  'OverridesController.requestOverride',
  'SchedulesController.createFreezeWindow',
  'SchedulesController.updateFreezeWindow',
  'SchedulesController.endFreezeWindowEarly',
  'SchedulesController.updateBusinessHours',
  'SchedulesController.upsertBusinessHours',
  'SchedulesController.simulateBusinessHours',
  'SchedulesController.setTimezone',
  'RulesController.create',
  'RulesController.update',
  'RulesController.toggle',
  'RulesController.setMode',
  'RulesController.setState',
  'RulesController.updateRateLimit',
  'RulesController.rotateWebhookSecret',
  'RulesController.setHmacSecret',
  'RulesController.rotateSecret',
  'RulesController.setHmac',
  'RulesController.retryScheduler',
  'RulesController.testWebhook',
  'RulesController.test',
  'BillingController.handleWebhook',
  'BillingController.refreshPlan',
  'TeamController.acceptInvitation',
  'ApprovalsController.requestApproval',
  'ApprovalsController.approve',
  'ApprovalsController.deny',
  'ApprovalsController.cancel',
  'ExportController.createExport',
  'ExportController.cancelExport',
  'NotificationsController.updatePreference',
  'NotificationsController.markAllRead',
  'NotificationsController.markRead',
  'NotificationsController.markCategoryRead',
  'NotificationsController.sendTestNotification',
  'NotificationsController.sendTestSlackNotification',
  'NotificationsController.sendTestDigest',
  'NotificationsController.sendTestTrigger',
  'NotificationsController.updateQuietHours',
  'NotificationsController.undoPreferenceChange',
  'NotificationsController.revokeUnsubscribeToken',
  'IntegrationsController.forceCheckHealth',
  'IntegrationsController.connect',
  'IntegrationsController.disconnect',
  'IntegrationsController.invalidateScanCache',
  'IntegrationsController.cancelScan',
]);

interface ControllerEntry {
  name: string;
  controller: new (...args: unknown[]) => unknown;
}

const CONTROLLERS: ControllerEntry[] = [
  { name: 'PoliciesController', controller: PoliciesController },
  { name: 'RulesController', controller: RulesController },
  { name: 'SchedulesController', controller: SchedulesController },
  { name: 'BillingController', controller: BillingController },
  { name: 'TeamController', controller: TeamController },
  { name: 'OrganizationsController', controller: OrganizationsController },
  { name: 'ApprovalsController', controller: ApprovalsController },
  { name: 'DeploySafetyController', controller: DeploySafetyController },
  { name: 'ExportController', controller: ExportController },
  { name: 'PacksController', controller: PacksController },
  { name: 'NotificationsController', controller: NotificationsController },
  { name: 'PolicyWebhookSettingsController', controller: PolicyWebhookSettingsController },
  { name: 'IntegrationsController', controller: IntegrationsController },
  { name: 'AuthController', controller: AuthController },
  { name: 'ExecutionsController', controller: ExecutionsController },
  { name: 'OverridesController', controller: OverridesController },
];

function getMutatingMethods(controller: new (...args: unknown[]) => unknown): Array<{ methodName: string; httpMethod: string }> {
  const prototype = controller.prototype;
  const methods: Array<{ methodName: string; httpMethod: string }> = [];

  for (const key of Object.getOwnPropertyNames(prototype)) {
    if (key === 'constructor') continue;
    const descriptor = Object.getOwnPropertyDescriptor(prototype, key);
    if (!descriptor?.value || typeof descriptor.value !== 'function') continue;

    const method = Reflect.getMetadata('method', descriptor.value);
    const path = Reflect.getMetadata('path', descriptor.value);
    if (path === undefined && method === undefined) continue;

    const httpMethodNum = method as number | undefined;
    if (httpMethodNum === undefined) continue;

    // NestJS RequestMethod enum: 0=GET, 1=POST, 2=PUT, 3=DELETE, 4=PATCH
    const httpMethodMap: Record<number, string> = { 0: 'GET', 1: 'POST', 2: 'PUT', 3: 'DELETE', 4: 'PATCH' };
    const httpMethod = httpMethodMap[httpMethodNum] ?? 'UNKNOWN';

    if (MUTATING_METHODS.includes(httpMethod)) {
      methods.push({ methodName: key, httpMethod });
    }
  }

  return methods;
}

describe('Decorator Coverage', () => {
  it('every mutating endpoint should have @Audit or be in AUDIT_EXCEPTIONS', () => {
    const missing: string[] = [];

    for (const { name, controller } of CONTROLLERS) {
      const methods = getMutatingMethods(controller);
      for (const { methodName } of methods) {
        const fullName = `${name}.${methodName}`;
        if (AUDIT_EXCEPTIONS.has(fullName)) continue;

        const descriptor = Object.getOwnPropertyDescriptor(controller.prototype, methodName);
        const hasAudit = Reflect.getMetadata(AUDIT_META_KEY, descriptor!.value!) !== undefined;
        if (!hasAudit) {
          missing.push(fullName);
        }
      }
    }

    if (missing.length > 0) {
      expect(missing).toEqual([]);
    }
  });

  it('every mutating endpoint should have @Roles or be in ROLES_EXCEPTIONS', () => {
    const missing: string[] = [];

    for (const { name, controller } of CONTROLLERS) {
      const methods = getMutatingMethods(controller);
      for (const { methodName } of methods) {
        const fullName = `${name}.${methodName}`;
        if (ROLES_EXCEPTIONS.has(fullName)) continue;

        const hasRoles = Reflect.getMetadata(ROLES_KEY, controller.prototype[methodName]) !== undefined;
        if (!hasRoles) {
          missing.push(fullName);
        }
      }
    }

    if (missing.length > 0) {
      expect(missing).toEqual([]);
    }
  });
});
