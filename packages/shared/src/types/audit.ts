export type AuditAction =
  | 'rule.created' | 'rule.edited' | 'rule.deleted' | 'rule.toggled' | 'rule.tested' | 'rule.mode_changed'
  | 'policy.created' | 'policy.edited' | 'policy.deleted' | 'policy.activated' | 'policy.deactivated'
  | 'approval.requested' | 'approval.approved' | 'approval.denied' | 'approval.auto_expired' | 'approval.cancelled'
  | 'team.member_invited' | 'team.member_removed' | 'team.member_role_changed'
  | 'integration.connected' | 'integration.disconnected'
  | 'freeze.created' | 'freeze.edited' | 'freeze.deleted' | 'freeze.ended_early'
  | 'security.token_rejected' | 'security.token_invalidated' | 'security.session_revoked'
  | 'security.sessions_cleared' | 'security.forced_signout' | 'security.config_updated'
  | 'notification.preference_changed' | 'notification.bulk_unsubscribed';

export interface AuditEvent {
  id: string;
  orgId: string;
  actorId: string;
  action: AuditAction;
  resourceType: string;
  resourceId: string | null;
  resourceName: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  actorName?: string;
  actorEmail?: string;
}
