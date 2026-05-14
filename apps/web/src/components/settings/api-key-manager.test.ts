import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

describe('ApiKeyManager — security', () => {
  const source = readFileSync(
    resolve(__dirname, './api-key-manager.tsx'),
    'utf-8',
  );

  it('does not generate keys client-side', () => {
    expect(source).not.toContain('randomBytes');
    expect(source).not.toContain('crypto.subtle');
    expect(source).not.toContain('Math.random()');
  });

  it('does not store full API keys in state', () => {
    expect(source).not.toContain('useState<string>(\'to_live_');
    expect(source).not.toContain('sk_live_');
  });

  it('uses hooks for API calls (not inline fetch)', () => {
    expect(source).toContain('useApiKeys');
    expect(source).toContain('useRevokeApiKey');
    expect(source).toContain('useRotateApiKey');
  });

  it('requires confirmation before destructive actions', () => {
    expect(source).toContain('revokeTarget');
    expect(source).toContain('rotateTarget');
  });
});
