export interface McpError {
  code: string;
  message: string;
  details?: Record<string, unknown>;
  retryAfterSeconds?: number;
}

export class TinyOpsClient {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
  ) {}

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const res = await fetch(url, {
      method,
      headers: {
        'Authorization': `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
        'X-MCP-Client': 'tinyops-mcp-server/0.1.0',
      },
      body: body ? JSON.stringify(body) : undefined,
    });

    if (!res.ok) {
      const error = await res.json().catch(() => ({ code: 'UNKNOWN', message: res.statusText }));
      throw new McpToolError(error.code ?? 'API_ERROR', error.message ?? `HTTP ${res.status}`, res.status, error.details);
    }

    if (res.status === 204) return {} as T;
    return res.json() as T;
  }

  get = <T>(path: string) => this.request<T>('GET', path);
  post = <T>(path: string, body?: unknown) => this.request<T>('POST', path, body);
  patch = <T>(path: string, body?: unknown) => this.request<T>('PATCH', path, body);
  del = <T>(path: string) => this.request<T>('DELETE', path);
}

export class McpToolError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'McpToolError';
  }

  toMcpContent() {
    return {
      isError: true,
      content: [{
        type: 'text' as const,
        text: JSON.stringify({
          error: this.code,
          message: this.message,
          ...(this.details && { details: this.details }),
          help: this.getHelpText(),
        }, null, 2),
      }],
    };
  }

  private getHelpText(): string {
    switch (this.code) {
      case 'PLAN_LIMIT_EXCEEDED': return 'Upgrade your plan or remove existing resources to continue.';
      case 'API_KEY_INVALID': return 'Check that your API key is valid and not expired or revoked.';
      case 'RATE_LIMITED': return `Try again in ${this.details?.retryAfterSeconds ?? 60} seconds.`;
      case 'SCOPE_INSUFFICIENT': return 'This action requires a higher-scoped API key (write or admin).';
      default: return 'Check the TinyOps dashboard for more details.';
    }
  }
}
