import { Injectable } from '@nestjs/common';

export interface TemplateContext {
  condition?: { result: unknown; pr?: { title: string; number: number; url: string } };
  trigger?: { data: unknown };
  org?: { owner: { email: string } };
  rule?: { name: string };
  now?: string;
}

@Injectable()
export class ActionService {
  private static readonly BLOCKED_SEGMENTS = new Set([
    '__proto__', 'constructor', 'prototype',
    '__definegetter__', '__definesetter__',
    '__lookupgetter__', '__lookupsetter__',
    'tostring', 'valueof',
  ]);

  resolveTemplates(
    params: Record<string, unknown>,
    context: TemplateContext,
  ): { resolved: Record<string, unknown>; unresolvedVars: string[] } {
    const unresolvedVars: string[] = [];
    const resolved = this.resolveObject(params, context, unresolvedVars);
    return { resolved, unresolvedVars };
  }

  private resolveObject(
    params: Record<string, unknown>,
    context: TemplateContext,
    unresolvedVars: string[],
  ): Record<string, unknown> {
    const resolved: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(params)) {
      if (typeof value === 'string') {
        resolved[key] = this.resolveString(value, context, unresolvedVars);
      } else if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        resolved[key] = this.resolveObject(
          value as Record<string, unknown>,
          context,
          unresolvedVars,
        );
      } else {
        resolved[key] = value;
      }
    }
    return resolved;
  }

  private resolveString(
    template: string,
    context: TemplateContext,
    unresolvedVars: string[],
  ): string {
    return template.replace(/\{\{([^}]+)\}\}/g, (_match, path: string) => {
      const value = this.getContextValue(path.trim(), context);
      if (value === undefined) {
        unresolvedVars.push(path.trim());
        return '[unavailable]';
      }
      if (value !== null && typeof value === 'object') {
        return JSON.stringify(value);
      }
      return String(value);
    });
  }

  private getContextValue(path: string, context: TemplateContext): unknown {
    const keys = path.split('.');
    let current: unknown = context;
    for (const key of keys) {
      if (ActionService.BLOCKED_SEGMENTS.has(key.toLowerCase())) return undefined;
      if (current == null || typeof current !== 'object') return undefined;
      current = (current as Record<string, unknown>)[key];
    }
    return current;
  }
}
