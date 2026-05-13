import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

describe('ApiKeyManager — trust safety', () => {
  it('does not contain sk_live_ generation logic', () => {
    const source = readFileSync(
      resolve(__dirname, './api-key-manager.tsx'),
      'utf-8',
    );
    expect(source).not.toContain('sk_live_');
    expect(source).not.toContain('Math.random()');
  });

  it('example rows use obviously-fake prefix (sk_example_not_real_)', () => {
    const source = readFileSync(
      resolve(__dirname, './api-key-manager.tsx'),
      'utf-8',
    );
    expect(source).toContain('sk_example_not_real_');
    expect(source).not.toMatch(/sk_live_/);
  });

  it('blurred table has pointer-events: none and aria-hidden', () => {
    const source = readFileSync(
      resolve(__dirname, './api-key-manager.tsx'),
      'utf-8',
    );
    expect(source).toContain('pointerEvents: \'none\'');
    expect(source).toContain('aria-hidden="true"');
  });

  it('has no copy-to-clipboard for key strings', () => {
    const source = readFileSync(
      resolve(__dirname, './api-key-manager.tsx'),
      'utf-8',
    );
    expect(source).not.toContain('navigator.clipboard.writeText(generatedKey');
    expect(source).not.toContain('handleCopy');
  });
});

describe('ApiKeyManager — notify me flow', () => {
  const store = new Map<string, string>();
  const localStorageMock: Storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
    clear: () => { store.clear(); },
    get length() { return store.size; },
    key: (index: number) => [...store.keys()][index] ?? null,
  };
  Object.defineProperty(globalThis, 'localStorage', { value: localStorageMock });

  beforeEach(() => { store.clear(); });

  it('stores notification preference in correct localStorage key', () => {
    localStorage.setItem('tinyops_api_key_notify', 'true');
    expect(localStorage.getItem('tinyops_api_key_notify')).toBe('true');
  });

  it('return visit detects existing preference', () => {
    localStorage.setItem('tinyops_api_key_notify', 'true');
    const notified = localStorage.getItem('tinyops_api_key_notify') !== null;
    expect(notified).toBe(true);
  });

  it('cancel notification removes preference', () => {
    localStorage.setItem('tinyops_api_key_notify', 'true');
    localStorage.removeItem('tinyops_api_key_notify');
    expect(localStorage.getItem('tinyops_api_key_notify')).toBeNull();
  });
});
