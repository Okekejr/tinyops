import { describe, it, expect, beforeEach, vi } from 'vitest';
import { saveOnboardingProgress, loadOnboardingProgress } from '../onboarding-persistence';

const store: Record<string, string> = {};
const localStorageMock = {
  getItem: (key: string) => store[key] ?? null,
  setItem: (key: string, value: string) => { store[key] = value; },
  removeItem: (key: string) => { delete store[key]; },
  clear: () => { for (const k of Object.keys(store)) delete store[k]; },
};
vi.stubGlobal('localStorage', localStorageMock);

describe('onboarding persistence sensitive key filter', () => {
  const orgId = 'org_test_123';

  beforeEach(() => {
    localStorageMock.clear();
  });

  it('strips token keys from flowState', () => {
    saveOnboardingProgress(orgId, {
      view: 'pack',
      packId: 'pr-health',
      flowState: { githubToken: 'ghp_secret123', repoName: 'my-repo' },
      meta: { packName: 'PR Health', stepLabel: 'connect', totalSteps: 3, currentStep: 1, completedSummary: '' },
    });

    const loaded = loadOnboardingProgress(orgId);
    expect(loaded).not.toBeNull();
    expect(loaded!.flowState).not.toHaveProperty('githubToken');
    expect(loaded!.flowState).toHaveProperty('repoName', 'my-repo');
  });

  it('strips secret, password, credential, apikey, apiSecret keys', () => {
    saveOnboardingProgress(orgId, {
      view: 'pack',
      packId: 'test',
      flowState: {
        secret: 'val1',
        password: 'val2',
        credential: 'val3',
        apikey: 'val4',
        apiSecret: 'val5',
        channelName: 'general',
      },
      meta: { packName: 'Test', stepLabel: 'step1', totalSteps: 2, currentStep: 1, completedSummary: '' },
    });

    const loaded = loadOnboardingProgress(orgId);
    expect(loaded!.flowState).toEqual({ channelName: 'general' });
  });

  it('is case insensitive', () => {
    saveOnboardingProgress(orgId, {
      view: 'pack',
      packId: 'test',
      flowState: { Token: 'val', SECRET: 'val', ApiKey: 'val', name: 'keep' },
      meta: { packName: 'Test', stepLabel: 'step1', totalSteps: 2, currentStep: 1, completedSummary: '' },
    });

    const loaded = loadOnboardingProgress(orgId);
    expect(loaded!.flowState).toEqual({ name: 'keep' });
  });

  it('does NOT match benign keys like path, pattern, hotkey', () => {
    saveOnboardingProgress(orgId, {
      view: 'pack',
      packId: 'test',
      flowState: { path: '/repos', pattern: '*.ts', hotkey: 'ctrl+s' },
      meta: { packName: 'Test', stepLabel: 'step1', totalSteps: 2, currentStep: 1, completedSummary: '' },
    });

    const loaded = loadOnboardingProgress(orgId);
    expect(loaded!.flowState).toEqual({ path: '/repos', pattern: '*.ts', hotkey: 'ctrl+s' });
  });

  it('recursively filters nested objects', () => {
    saveOnboardingProgress(orgId, {
      view: 'pack',
      packId: 'test',
      flowState: {
        github: { token: 'ghp_123', org: 'myorg' },
        config: { threshold: 5 },
      },
      meta: { packName: 'Test', stepLabel: 'step1', totalSteps: 2, currentStep: 1, completedSummary: '' },
    });

    const loaded = loadOnboardingProgress(orgId);
    expect(loaded!.flowState).toEqual({
      github: { org: 'myorg' },
      config: { threshold: 5 },
    });
  });

  it('passes string arrays through unchanged', () => {
    saveOnboardingProgress(orgId, {
      view: 'pack',
      packId: 'test',
      flowState: { repos: ['repo1', 'repo2'], name: 'test' },
      meta: { packName: 'Test', stepLabel: 'step1', totalSteps: 2, currentStep: 1, completedSummary: '' },
    });

    const loaded = loadOnboardingProgress(orgId);
    expect(loaded!.flowState).toEqual({ repos: ['repo1', 'repo2'], name: 'test' });
  });

  it('filters sensitive keys inside arrays of objects', () => {
    saveOnboardingProgress(orgId, {
      view: 'pack',
      packId: 'test',
      flowState: { integrations: [{ name: 'github', token: 'ghp_123' }, { name: 'slack', credential: 'xoxb' }] },
      meta: { packName: 'Test', stepLabel: 'step1', totalSteps: 2, currentStep: 1, completedSummary: '' },
    });

    const loaded = loadOnboardingProgress(orgId);
    expect(loaded!.flowState).toEqual({ integrations: [{ name: 'github' }, { name: 'slack' }] });
  });

  it('returns empty object for all-sensitive input', () => {
    saveOnboardingProgress(orgId, {
      view: 'pack',
      packId: 'test',
      flowState: { token: 'a', secret: 'b', password: 'c' },
      meta: { packName: 'Test', stepLabel: 'step1', totalSteps: 2, currentStep: 1, completedSummary: '' },
    });

    const loaded = loadOnboardingProgress(orgId);
    expect(loaded!.flowState).toEqual({});
  });
});
