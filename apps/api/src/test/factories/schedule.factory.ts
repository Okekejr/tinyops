export function buildFreezeWindow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'fw-1',
    orgId: 'org-1',
    name: 'Deploy Freeze',
    startsAt: new Date(),
    endsAt: new Date(Date.now() + 4 * 60 * 60 * 1000),
    recurrenceRule: null,
    reason: null,
    isActive: true,
    createdBy: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

export function buildBusinessHours(overrides: Record<string, unknown> = {}) {
  return {
    id: 'bh-1',
    orgId: 'org-1',
    schedule: {
      monday: { enabled: true, start: '09:00', end: '17:00' },
      tuesday: { enabled: true, start: '09:00', end: '17:00' },
      wednesday: { enabled: true, start: '09:00', end: '17:00' },
      thursday: { enabled: true, start: '09:00', end: '17:00' },
      friday: { enabled: true, start: '09:00', end: '17:00' },
      saturday: { enabled: false, start: '09:00', end: '17:00' },
      sunday: { enabled: false, start: '09:00', end: '17:00' },
    },
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}
