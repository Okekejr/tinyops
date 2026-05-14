import type { OrgRole } from '../types/user';

export const ROLE_PERMISSIONS: Record<OrgRole, {
  canCreateRules: boolean;
  canEditOwnRules: boolean;
  canEditAllRules: boolean;
  canDeleteRules: boolean;
  canToggleRules: boolean;
  canSetRulesLive: boolean;
  canManagePacks: boolean;
  canManageMembers: boolean;
  canManageOrg: boolean;
  canApprove: boolean;
  canViewAuditLog: boolean;
  canExportAuditLog: boolean;
  canManageBilling: boolean;
  canRetryEvaluation: boolean;
  canPromotePolicy: boolean;
}> = {
  owner: {
    canCreateRules: true,
    canEditOwnRules: true,
    canEditAllRules: true,
    canDeleteRules: true,
    canToggleRules: true,
    canSetRulesLive: true,
    canManagePacks: true,
    canManageMembers: true,
    canManageOrg: true,
    canApprove: true,
    canViewAuditLog: true,
    canExportAuditLog: true,
    canManageBilling: true,
    canRetryEvaluation: true,
    canPromotePolicy: true,
  },
  admin: {
    canCreateRules: true,
    canEditOwnRules: true,
    canEditAllRules: true,
    canDeleteRules: true,
    canToggleRules: true,
    canSetRulesLive: true,
    canManagePacks: true,
    canManageMembers: true,
    canManageOrg: true,
    canApprove: true,
    canViewAuditLog: true,
    canExportAuditLog: true,
    canManageBilling: false,
    canRetryEvaluation: true,
    canPromotePolicy: true,
  },
  member: {
    canCreateRules: true,
    canEditOwnRules: true,
    canEditAllRules: false,
    canDeleteRules: false,
    canToggleRules: false,
    canSetRulesLive: false,
    canManagePacks: false,
    canManageMembers: false,
    canManageOrg: false,
    canApprove: false,
    canViewAuditLog: true,
    canExportAuditLog: false,
    canManageBilling: false,
    canRetryEvaluation: false,
    canPromotePolicy: false,
  },
};
