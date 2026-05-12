import type { IntegrationCredentials, ProviderCheck, ProviderAction, ActionResult, ValidateCredentialsResult } from '@tinyops/shared';
import { appConfig } from '../../common/app-config';

export type ProviderContext = { repo?: string; channel?: string; prNumber?: number; sha?: string; state?: 'open' | 'merged' };

export class HttpError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = 'HttpError';
  }
}

export abstract class BaseProvider {
  abstract readonly name: string;
  abstract readonly checks: ProviderCheck[];
  abstract readonly actions: ProviderAction[];

  abstract fetchData(credentials: IntegrationCredentials, check: string, context?: ProviderContext): Promise<unknown>;
  abstract executeAction(
    credentials: IntegrationCredentials,
    method: string,
    params: Record<string, unknown>,
    context?: ProviderContext,
  ): Promise<ActionResult>;
  abstract validateCredentials(credentials: IntegrationCredentials): Promise<ValidateCredentialsResult>;

  protected async httpGet(url: string, headers: Record<string, string> = {}, timeoutMs: number = appConfig.http.defaultTimeoutMs): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { headers, signal: controller.signal });
      if (!res.ok) throw new HttpError(res.status, `HTTP ${res.status}: ${res.statusText}`);
      return res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  protected async httpPost(
    url: string,
    body: unknown,
    headers: Record<string, string> = {},
    timeoutMs = appConfig.http.defaultTimeoutMs,
  ): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!res.ok) throw new HttpError(res.status, `HTTP ${res.status}: ${res.statusText}`);
      return res.json();
    } finally {
      clearTimeout(timer);
    }
  }
}
