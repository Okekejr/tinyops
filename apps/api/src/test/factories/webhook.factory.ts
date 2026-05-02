export function buildWebhookDelivery(overrides: Record<string, unknown> = {}) {
  return {
    id: 'delivery-1',
    orgId: 'org-1',
    policyId: null,
    deliveryId: 'del-123',
    statusCode: 200,
    success: true,
    durationMs: 150,
    requestHeaders: {},
    requestBody: '{}',
    responseHeaders: {},
    responseBody: '',
    errorMessage: null,
    receivedAt: new Date(),
    ...overrides,
  };
}
