import { Injectable } from '@nestjs/common';
import type { ActionResult } from '@tinyops/shared';

export interface TemplateContext {
  condition?: { result: unknown };
  trigger?: { data: unknown };
  org?: { owner: { email: string } };
  rule?: { name: string };
  now?: string;
}

@Injectable()
export class ActionService {
  resolveTemplates(
    params: Record<string, unknown>,
    context: TemplateContext,
  ): Record<string, unknown> {
    const resolved: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(params)) {
      if (typeof value === 'string') {
        resolved[key] = this.resolveString(value, context);
      } else if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        resolved[key] = this.resolveTemplates(
          value as Record<string, unknown>,
          context,
        );
      } else {
        resolved[key] = value;
      }
    }
    return resolved;
  }

  private resolveString(template: string, context: TemplateContext): string {
    return template.replace(/\{\{([^}]+)\}\}/g, (match, path: string) => {
      const value = this.getContextValue(path.trim(), context);
      if (value === undefined) return match;
      return String(value);
    });
  }

  private getContextValue(path: string, context: TemplateContext): unknown {
    const keys = path.split('.');
    let current: unknown = context;
    for (const key of keys) {
      if (current == null || typeof current !== 'object') return undefined;
      current = (current as Record<string, unknown>)[key];
    }
    return current;
  }

  async executeAction(
    provider: string,
    method: string,
    params: Record<string, unknown>,
    _fetchAction?: (
      provider: string,
      method: string,
      params: Record<string, unknown>,
    ) => Promise<ActionResult>,
  ): Promise<ActionResult> {
    if (_fetchAction) {
      return _fetchAction(provider, method, params);
    }
    throw new Error(`No action handler configured for ${provider}.${method}`);
  }
}
