export function buildDataExport(overrides: Record<string, unknown> = {}) {
  return {
    id: 'export-1',
    orgId: 'org-1',
    requestedBy: 'user-1',
    status: 'pending',
    includes: ['rules', 'audit_logs'],
    progress: 0,
    currentStep: null,
    fileKey: null,
    fileSize: null,
    fileName: null,
    expiresAt: null,
    error: null,
    createdAt: new Date('2026-05-01T10:00:00Z'),
    completedAt: null,
    ...overrides,
  };
}
