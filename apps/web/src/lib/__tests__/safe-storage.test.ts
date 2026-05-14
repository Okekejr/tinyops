import { describe, it, expect, beforeEach, vi } from 'vitest';

const store: Record<string, string> = {};
const localStorageMock = {
  getItem: vi.fn((key: string) => store[key] ?? null),
  setItem: vi.fn((key: string, value: string) => { store[key] = value; }),
  removeItem: vi.fn((key: string) => { delete store[key]; }),
  clear: () => { for (const k of Object.keys(store)) delete store[k]; },
};
vi.stubGlobal('localStorage', localStorageMock);

const sessionStore: Record<string, string> = {};
const sessionStorageMock = {
  getItem: vi.fn((key: string) => sessionStore[key] ?? null),
  setItem: vi.fn((key: string, value: string) => { sessionStore[key] = value; }),
  removeItem: vi.fn((key: string) => { delete sessionStore[key]; }),
  clear: () => { for (const k of Object.keys(sessionStore)) delete sessionStore[k]; },
};
vi.stubGlobal('sessionStorage', sessionStorageMock);

describe('safeLocalStorage', () => {
  beforeEach(() => {
    localStorageMock.clear();
    localStorageMock.getItem.mockImplementation((key: string) => store[key] ?? null);
    localStorageMock.setItem.mockImplementation((key: string, value: string) => { store[key] = value; });
    localStorageMock.removeItem.mockImplementation((key: string) => { delete store[key]; });
  });

  // Fresh import per test to reset cached availability
  async function freshImport() {
    vi.resetModules();
    const mod = await import('../safe-storage');
    return mod;
  }

  it('stores and retrieves values', async () => {
    const { safeLocalStorage } = await freshImport();
    safeLocalStorage.setItem('key', 'value');
    expect(safeLocalStorage.getItem('key')).toBe('value');
  });

  it('returns null for missing keys', async () => {
    const { safeLocalStorage } = await freshImport();
    expect(safeLocalStorage.getItem('nonexistent')).toBeNull();
  });

  it('falls back to memory when localStorage throws on setItem', async () => {
    localStorageMock.setItem.mockImplementation(() => { throw new DOMException('QuotaExceededError'); });
    const { safeLocalStorage } = await freshImport();
    safeLocalStorage.setItem('quota-key', 'fallback-value');
    expect(safeLocalStorage.getItem('quota-key')).toBe('fallback-value');
  });

  it('falls back to memory when localStorage is unavailable', async () => {
    localStorageMock.setItem.mockImplementation(() => { throw new DOMException('SecurityError'); });
    localStorageMock.getItem.mockImplementation(() => { throw new DOMException('SecurityError'); });
    localStorageMock.removeItem.mockImplementation(() => { throw new DOMException('SecurityError'); });
    const { safeLocalStorage } = await freshImport();
    safeLocalStorage.setItem('private-key', 'memory-value');
    expect(safeLocalStorage.getItem('private-key')).toBe('memory-value');
  });

  it('removeItem removes from both real storage and fallback', async () => {
    const { safeLocalStorage } = await freshImport();
    safeLocalStorage.setItem('remove-me', 'present');
    expect(safeLocalStorage.getItem('remove-me')).toBe('present');
    safeLocalStorage.removeItem('remove-me');
    expect(safeLocalStorage.getItem('remove-me')).toBeNull();
  });

  it('memory fallback persists across get/set within same session', async () => {
    localStorageMock.setItem.mockImplementation(() => { throw new DOMException('QuotaExceededError'); });
    const { safeLocalStorage } = await freshImport();
    safeLocalStorage.setItem('persist-a', 'one');
    safeLocalStorage.setItem('persist-b', 'two');
    expect(safeLocalStorage.getItem('persist-a')).toBe('one');
    expect(safeLocalStorage.getItem('persist-b')).toBe('two');
  });

  it('localStorage and sessionStorage have isolated fallbacks', async () => {
    localStorageMock.setItem.mockImplementation(() => { throw new DOMException('SecurityError'); });
    sessionStorageMock.setItem.mockImplementation(() => { throw new DOMException('SecurityError'); });
    const { safeLocalStorage, safeSessionStorage } = await freshImport();
    safeLocalStorage.setItem('shared-key', 'local-val');
    safeSessionStorage.setItem('shared-key', 'session-val');
    expect(safeLocalStorage.getItem('shared-key')).toBe('local-val');
    expect(safeSessionStorage.getItem('shared-key')).toBe('session-val');
  });
});
