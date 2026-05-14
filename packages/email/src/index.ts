export { sendEmail, sendTemplateEmail } from './client';
export type { SendEmailOptions, SendTemplateEmailOptions } from './client';

export { colors, fonts, text, spacing, hr } from './components/styles';

export { Layout } from './components/layout';
export { EmailLogo } from './components/logo';
export { CtaButton } from './components/cta-button';
export { DataCard } from './components/data-card';
export { InfoRow } from './components/info-row';
export { AlertBox } from './components/alert-box';
export { StatusIndicator } from './components/status-indicator';
export { MetricRow } from './components/metric-row';
export { MetricDisplay } from './components/metric-display';
export { CodeBlock } from './components/code-block';
export { Divider } from './components/divider';
export { ProgressBar } from './components/progress-bar';
export { StepList } from './components/step-list';

import { Welcome } from './templates/welcome';
import { TeamInvitation } from './templates/team-invitation';
import { ApprovalRequest } from './templates/approval-request';
import { PaymentFailed } from './templates/payment-failed';
import { PlanChange } from './templates/plan-change';
import { DailyDigest } from './templates/daily-digest';
import { PrHealthDigest } from './templates/pr-health-digest';
import { ApprovalResponse } from './templates/approval-response';
import { ApprovalExpired } from './templates/approval-expired';
import { ApprovalReminder } from './templates/approval-reminder';
import { UsageLimit } from './templates/usage-limit';
import { RuleAlert } from './templates/rule-alert';
import { IntegrationIssue } from './templates/integration-issue';
import { CostGuardAlert } from './templates/cost-guard-alert';
import { DeploySafetyAlert } from './templates/deploy-safety-alert';
import { PolicyViolation } from './templates/policy-violation';
import { PolicyEvaluationError } from './templates/policy-evaluation-error';
import { InvitationReminder } from './templates/invitation-reminder';
import { IntegrationRestored } from './templates/integration-restored';
import { NotificationTest } from './templates/notification-test';
import { PasswordReset } from './templates/password-reset';
import { OauthLoginHelp } from './templates/oauth-login-help';
import { RuleExecution } from './templates/rule-execution';
import { SystemAlert } from './templates/system-alert';
import { TransferCompleteOldOwner } from './templates/transfer-complete-old-owner';
import { TransferCompleteNewOwner } from './templates/transfer-complete-new-owner';
import { TransferUndone } from './templates/transfer-undone';
import { ExportReady } from './templates/export-ready';
import { ExportFailed } from './templates/export-failed';
import { ExportExpiryReminder } from './templates/export-expiry-reminder';
import { TransferUndoReminder } from './templates/transfer-undo-reminder';
import { ProductUpdate } from './templates/product-update';
import { OrgDeletionInitiated } from './templates/org-deletion-initiated';
import { OrgDeletionCancelled } from './templates/org-deletion-cancelled';
import { OrgDeletionComplete } from './templates/org-deletion-complete';
import { AccountDeletionConfirm } from './templates/account-deletion-confirm';
import { AccountDeletionComplete } from './templates/account-deletion-complete';
import { OwnershipTransferred } from './templates/ownership-transferred';
import { SecurityAlert } from './templates/security-alert';
import { PreferenceChangeAlert } from './templates/preference-change-alert';
import { UnsubscribeLinkRefresh } from './templates/unsubscribe-link-refresh';
import { WaitlistConfirmation } from './templates/waitlist-confirmation';
import { LifecycleActivation } from './templates/lifecycle-activation';
import { LifecycleValueDemo } from './templates/lifecycle-value-demo';
import { LifecycleCaseStudy } from './templates/lifecycle-case-study';
import { LifecycleUpgradeOffer } from './templates/lifecycle-upgrade-offer';

export {
  Welcome, TeamInvitation, ApprovalRequest, PaymentFailed, PlanChange, DailyDigest,
  PrHealthDigest, ApprovalResponse, UsageLimit, RuleAlert, IntegrationIssue,
  CostGuardAlert, DeploySafetyAlert, PolicyViolation, PolicyEvaluationError, InvitationReminder, IntegrationRestored, ApprovalExpired, ApprovalReminder,
  NotificationTest, PasswordReset, OauthLoginHelp, RuleExecution, SystemAlert, ProductUpdate,
  TransferCompleteOldOwner, TransferCompleteNewOwner, TransferUndone,
  ExportReady, ExportFailed, ExportExpiryReminder, TransferUndoReminder,
  OrgDeletionInitiated, OrgDeletionCancelled, OrgDeletionComplete, AccountDeletionConfirm, AccountDeletionComplete, OwnershipTransferred,
  SecurityAlert,
  PreferenceChangeAlert,
  UnsubscribeLinkRefresh,
  WaitlistConfirmation,
  LifecycleActivation,
  LifecycleValueDemo,
  LifecycleCaseStudy,
  LifecycleUpgradeOffer,
};
export type { WelcomeProps } from './templates/welcome';
export type { TeamInvitationProps } from './templates/team-invitation';
export type { ApprovalRequestProps } from './templates/approval-request';
export type { PaymentFailedProps } from './templates/payment-failed';
export type { PlanChangeProps } from './templates/plan-change';
export type { DailyDigestProps, DigestSection } from './templates/daily-digest';
export type { PrHealthDigestProps } from './templates/pr-health-digest';
export type { ApprovalResponseProps } from './templates/approval-response';
export type { ApprovalExpiredProps } from './templates/approval-expired';
export type { ApprovalReminderProps } from './templates/approval-reminder';
export type { UsageLimitProps } from './templates/usage-limit';
export type { RuleAlertProps } from './templates/rule-alert';
export type { IntegrationIssueProps } from './templates/integration-issue';
export type { CostGuardAlertProps } from './templates/cost-guard-alert';
export type { DeploySafetyAlertProps } from './templates/deploy-safety-alert';
export type { PolicyViolationProps } from './templates/policy-violation';
export type { PolicyEvaluationErrorProps } from './templates/policy-evaluation-error';
export type { InvitationReminderProps } from './templates/invitation-reminder';
export type { IntegrationRestoredProps } from './templates/integration-restored';
export type { NotificationTestProps } from './templates/notification-test';
export type { PasswordResetProps } from './templates/password-reset';
export type { OauthLoginHelpProps } from './templates/oauth-login-help';
export type { RuleExecutionProps } from './templates/rule-execution';
export type { SystemAlertProps } from './templates/system-alert';
export type { TransferCompleteOldOwnerProps } from './templates/transfer-complete-old-owner';
export type { TransferCompleteNewOwnerProps } from './templates/transfer-complete-new-owner';
export type { TransferUndoneProps } from './templates/transfer-undone';
export type { ExportReadyProps } from './templates/export-ready';
export type { ExportFailedProps } from './templates/export-failed';
export type { ExportExpiryReminderProps } from './templates/export-expiry-reminder';
export type { TransferUndoReminderProps } from './templates/transfer-undo-reminder';
export type { ProductUpdateProps } from './templates/product-update';
export type { OrgDeletionInitiatedProps } from './templates/org-deletion-initiated';
export type { OrgDeletionCancelledProps } from './templates/org-deletion-cancelled';
export type { OrgDeletionCompleteProps } from './templates/org-deletion-complete';
export type { AccountDeletionConfirmProps } from './templates/account-deletion-confirm';
export type { AccountDeletionCompleteProps } from './templates/account-deletion-complete';
export type { OwnershipTransferredProps } from './templates/ownership-transferred';
export type { SecurityAlertProps } from './templates/security-alert';
export type { WaitlistConfirmationProps } from './templates/waitlist-confirmation';
export type { LifecycleActivationProps } from './templates/lifecycle-activation';
export type { LifecycleValueDemoProps } from './templates/lifecycle-value-demo';
export type { LifecycleCaseStudyProps } from './templates/lifecycle-case-study';
export type { LifecycleUpgradeOfferProps } from './templates/lifecycle-upgrade-offer';

export interface TemplateEntry {
  component: React.ComponentType<any>;
  from: 'transactional';
}

export const templates: Record<string, TemplateEntry> = {
  welcome: { component: Welcome, from: 'transactional' },
  'team-invitation': { component: TeamInvitation, from: 'transactional' },
  'approval-request': { component: ApprovalRequest, from: 'transactional' },
  'payment-failed': { component: PaymentFailed, from: 'transactional' },
  'plan-change': { component: PlanChange, from: 'transactional' },
  'daily-digest': { component: DailyDigest, from: 'transactional' },
  'pr-health-digest': { component: PrHealthDigest, from: 'transactional' },
  'approval-response': { component: ApprovalResponse, from: 'transactional' },
  'approval-expired': { component: ApprovalExpired, from: 'transactional' },
  'approval-reminder': { component: ApprovalReminder, from: 'transactional' },
  'usage-limit': { component: UsageLimit, from: 'transactional' },
  'rule-alert': { component: RuleAlert, from: 'transactional' },
  'integration-issue': { component: IntegrationIssue, from: 'transactional' },
  'cost-guard-alert': { component: CostGuardAlert, from: 'transactional' },
  'deploy-safety-alert': { component: DeploySafetyAlert, from: 'transactional' },
  'policy-violation': { component: PolicyViolation, from: 'transactional' },
  'policy-evaluation-error': { component: PolicyEvaluationError, from: 'transactional' },
  'invitation-reminder': { component: InvitationReminder, from: 'transactional' },
  'integration-restored': { component: IntegrationRestored, from: 'transactional' },
  'notification-test': { component: NotificationTest, from: 'transactional' },
  'password-reset': { component: PasswordReset, from: 'transactional' },
  'oauth-login-help': { component: OauthLoginHelp, from: 'transactional' },
  'rule-execution': { component: RuleExecution, from: 'transactional' },
  'system-alert': { component: SystemAlert, from: 'transactional' },
  'transfer-complete-old-owner': { component: TransferCompleteOldOwner, from: 'transactional' },
  'transfer-complete-new-owner': { component: TransferCompleteNewOwner, from: 'transactional' },
  'transfer-undone': { component: TransferUndone, from: 'transactional' },
  'export-ready': { component: ExportReady, from: 'transactional' },
  'export-failed': { component: ExportFailed, from: 'transactional' },
  'export-expiry-reminder': { component: ExportExpiryReminder, from: 'transactional' },
  'transfer-undo-reminder': { component: TransferUndoReminder, from: 'transactional' },
  'product-update': { component: ProductUpdate, from: 'transactional' },
  'org-deletion-initiated': { component: OrgDeletionInitiated, from: 'transactional' },
  'org-deletion-cancelled': { component: OrgDeletionCancelled, from: 'transactional' },
  'org-deletion-complete': { component: OrgDeletionComplete, from: 'transactional' },
  'account-deletion-confirm': { component: AccountDeletionConfirm, from: 'transactional' },
  'account-deletion-complete': { component: AccountDeletionComplete, from: 'transactional' },
  'ownership-transferred': { component: OwnershipTransferred, from: 'transactional' },
  'security-alert': { component: SecurityAlert, from: 'transactional' },
  'preference-change-alert': { component: PreferenceChangeAlert, from: 'transactional' },
  'unsubscribe-link-refresh': { component: UnsubscribeLinkRefresh, from: 'transactional' },
  'waitlist-confirmation': { component: WaitlistConfirmation, from: 'transactional' },
  'lifecycle-activation': { component: LifecycleActivation, from: 'transactional' },
  'lifecycle-value-demo': { component: LifecycleValueDemo, from: 'transactional' },
  'lifecycle-case-study': { component: LifecycleCaseStudy, from: 'transactional' },
  'lifecycle-upgrade-offer': { component: LifecycleUpgradeOffer, from: 'transactional' },
};

export type TemplateId = keyof typeof templates;
