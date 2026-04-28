import type { ActionResult } from './integration';

export interface IntegrationBridge {
  fetchData(
    orgId: string,
    provider: string,
    check: string,
    context?: { repo?: string; channel?: string },
  ): Promise<unknown>;
  executeAction(
    orgId: string,
    provider: string,
    method: string,
    params: Record<string, unknown>,
    context?: { repo?: string },
  ): Promise<ActionResult>;
}
