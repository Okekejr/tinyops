import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';

// Provide a minimal localStorage mock for Node environment
const store = new Map<string, string>();
const localStorageMock: Storage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => { store.set(key, value); },
  removeItem: (key: string) => { store.delete(key); },
  clear: () => { store.clear(); },
  get length() { return store.size; },
  key: (index: number) => [...store.keys()][index] ?? null,
};

Object.defineProperty(globalThis, 'localStorage', {
  value: localStorageMock,
  writable: true,
  configurable: true,
});

import {
  saveOnboardingProgress,
  loadOnboardingProgress,
  clearOnboardingProgress,
} from './onboarding-persistence';

function makeMeta(overrides: Partial<{
  packName: string;
  stepLabel: string;
  totalSteps: number;
  currentStep: number;
  completedSummary: string;
}> = {}) {
  return {
    packName: 'PR Health',
    stepLabel: 'Configure',
    totalSteps: 4,
    currentStep: 2,
    completedSummary: 'GitHub connected.',
    ...overrides,
  };
}

function makeProgress(overrides: Record<string, unknown> = {}) {
  return {
    view: 'pack' as const,
    packId: 'pr-health',
    flowState: { step: 2, selectedRepo: 'acme/api' },
    meta: makeMeta(),
    ...overrides,
  };
}

describe('onboarding-persistence', () => {
  beforeEach(() => {
    store.clear();
    vi.restoreAllMocks();
  });

  describe('saveOnboardingProgress', () => {
    it('writes valid JSON to localStorage', () => {
      saveOnboardingProgress('org-1', makeProgress());

      const raw = localStorage.getItem('tinyops_onboarding_progress');
      expect(raw).not.toBeNull();

      const parsed = JSON.parse(raw!);
      expect(parsed.version).toBe(1);
      expect(parsed.orgId).toBe('org-1');
      expect(parsed.view).toBe('pack');
      expect(parsed.meta.packName).toBe('PR Health');
      expect(typeof parsed.savedAt).toBe('number');
    });

    it('silently handles QuotaExceededError', () => {
      const original = localStorage.setItem;
      localStorage.setItem = () => {
        throw new DOMException('quota exceeded', 'QuotaExceededError');
      };

      expect(() => {
        saveOnboardingProgress('org-1', makeProgress());
      }).not.toThrow();

      localStorage.setItem = original;
    });

    it('rejects terminal steps (does not write)', () => {
      saveOnboardingProgress('org-1', makeProgress({
        meta: makeMeta({ stepLabel: 'success' }),
      }));

      expect(localStorage.getItem('tinyops_onboarding_progress')).toBeNull();
    });

    it('rejects terminal step "applying"', () => {
      saveOnboardingProgress('org-1', makeProgress({
        meta: makeMeta({ stepLabel: 'applying' }),
      }));

      expect(localStorage.getItem('tinyops_onboarding_progress')).toBeNull();
    });

    it('rejects terminal step "all-clear"', () => {
      saveOnboardingProgress('org-1', makeProgress({
        meta: makeMeta({ stepLabel: 'all-clear' }),
      }));

      expect(localStorage.getItem('tinyops_onboarding_progress')).toBeNull();
    });

    it('does not write if shape validation fails (missing meta)', () => {
      saveOnboardingProgress('org-1', {
        view: 'pack',
        packId: 'pr-health',
        flowState: {},
        meta: {} as never,
      });

      expect(localStorage.getItem('tinyops_onboarding_progress')).toBeNull();
    });
  });

  describe('loadOnboardingProgress', () => {
    it('returns null for missing key', () => {
      expect(loadOnboardingProgress('org-1')).toBeNull();
    });

    it('returns valid saved progress', () => {
      saveOnboardingProgress('org-1', makeProgress());

      const loaded = loadOnboardingProgress('org-1');
      expect(loaded).not.toBeNull();
      expect(loaded!.view).toBe('pack');
      expect(loaded!.meta.packName).toBe('PR Health');
    });

    it('returns null for expired TTL (>72h)', () => {
      saveOnboardingProgress('org-1', makeProgress());

      const raw = JSON.parse(localStorage.getItem('tinyops_onboarding_progress')!);
      raw.savedAt = Date.now() - 73 * 60 * 60 * 1000;
      localStorage.setItem('tinyops_onboarding_progress', JSON.stringify(raw));

      expect(loadOnboardingProgress('org-1')).toBeNull();
      expect(localStorage.getItem('tinyops_onboarding_progress')).toBeNull();
    });

    it('returns null for wrong version', () => {
      saveOnboardingProgress('org-1', makeProgress());

      const raw = JSON.parse(localStorage.getItem('tinyops_onboarding_progress')!);
      raw.version = 99;
      localStorage.setItem('tinyops_onboarding_progress', JSON.stringify(raw));

      expect(loadOnboardingProgress('org-1')).toBeNull();
      expect(localStorage.getItem('tinyops_onboarding_progress')).toBeNull();
    });

    it('returns null for different orgId', () => {
      saveOnboardingProgress('org-1', makeProgress());

      expect(loadOnboardingProgress('org-2')).toBeNull();
      expect(localStorage.getItem('tinyops_onboarding_progress')).not.toBeNull();
    });

    it('returns null for corrupted JSON', () => {
      localStorage.setItem('tinyops_onboarding_progress', 'not-json{{{');

      expect(loadOnboardingProgress('org-1')).toBeNull();
      expect(localStorage.getItem('tinyops_onboarding_progress')).toBeNull();
    });

    it('returns null for malformed shape (missing meta field)', () => {
      localStorage.setItem(
        'tinyops_onboarding_progress',
        JSON.stringify({
          version: 1,
          savedAt: Date.now(),
          orgId: 'org-1',
          view: 'pack',
          packId: 'pr-health',
          flowState: {},
        }),
      );

      expect(loadOnboardingProgress('org-1')).toBeNull();
    });

    it('returns null for invalid view value', () => {
      localStorage.setItem(
        'tinyops_onboarding_progress',
        JSON.stringify({
          version: 1,
          savedAt: Date.now(),
          orgId: 'org-1',
          view: 'quick-start',
          packId: null,
          flowState: {},
          meta: makeMeta(),
        }),
      );

      expect(loadOnboardingProgress('org-1')).toBeNull();
    });
  });

  describe('clearOnboardingProgress', () => {
    it('removes the key', () => {
      saveOnboardingProgress('org-1', makeProgress());
      expect(localStorage.getItem('tinyops_onboarding_progress')).not.toBeNull();

      clearOnboardingProgress();
      expect(localStorage.getItem('tinyops_onboarding_progress')).toBeNull();
    });

    it('does not throw when key is missing', () => {
      expect(() => clearOnboardingProgress()).not.toThrow();
    });
  });

  describe('missing localStorage', () => {
    let originalLs: Storage;

    beforeEach(() => {
      originalLs = globalThis.localStorage;
    });

    afterEach(() => {
      Object.defineProperty(globalThis, 'localStorage', {
        value: originalLs,
        writable: true,
        configurable: true,
      });
    });

    it('save handles missing localStorage gracefully', () => {
      Object.defineProperty(globalThis, 'localStorage', {
        get: () => { throw new Error('localStorage unavailable'); },
        configurable: true,
      });

      expect(() => {
        saveOnboardingProgress('org-1', makeProgress());
      }).not.toThrow();
    });

    it('load handles missing localStorage gracefully', () => {
      Object.defineProperty(globalThis, 'localStorage', {
        get: () => { throw new Error('localStorage unavailable'); },
        configurable: true,
      });

      expect(loadOnboardingProgress('org-1')).toBeNull();
    });

    it('clear handles missing localStorage gracefully', () => {
      Object.defineProperty(globalThis, 'localStorage', {
        get: () => { throw new Error('localStorage unavailable'); },
        configurable: true,
      });

      expect(() => clearOnboardingProgress()).not.toThrow();
    });
  });
});
