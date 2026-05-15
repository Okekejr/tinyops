function createSafeStorage(getStorage: () => Storage) {
  const memoryFallback = new Map<string, string>();
  let available: boolean | null = null;

  function checkAvailable(): boolean {
    if (available !== null) return available;
    if (typeof window === 'undefined') { available = false; return false; }
    try {
      const storage = getStorage();
      const key = '__tinyops_test__';
      storage.setItem(key, '1');
      storage.removeItem(key);
      available = true;
    } catch {
      available = false;
    }
    return available;
  }

  return {
    getItem(key: string): string | null {
      if (checkAvailable()) {
        try { return getStorage().getItem(key); }
        catch { /* fall through to memory */ }
      }
      return memoryFallback.get(key) ?? null;
    },

    setItem(key: string, value: string): void {
      memoryFallback.set(key, value);
      if (checkAvailable()) {
        try { getStorage().setItem(key, value); }
        catch { /* quota exceeded — value persists in memory fallback */ }
      }
    },

    removeItem(key: string): void {
      memoryFallback.delete(key);
      if (checkAvailable()) {
        try { getStorage().removeItem(key); }
        catch { /* noop */ }
      }
    },

    isAvailable(): boolean {
      return checkAvailable();
    },
  };
}

export const safeLocalStorage = createSafeStorage(() => localStorage);
export const safeSessionStorage = createSafeStorage(() => sessionStorage);
