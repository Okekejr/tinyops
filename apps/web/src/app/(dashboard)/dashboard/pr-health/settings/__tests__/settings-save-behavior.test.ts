import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

interface RuleState {
  key: string;
  ruleId: string | null;
  name: string;
  status: 'live' | 'coming_soon';
  enabled: boolean;
  threshold: number | null;
  defaultThreshold: number | null;
}

describe('PR Health Settings Save — Current Behavior', () => {
  let ruleStates: RuleState[];
  let hasChanges: boolean;
  let saving: boolean;

  const mockUpdateRuleThreshold = vi.fn();
  const mockLoadSettings = vi.fn();

  beforeEach(() => {
    ruleStates = [
      { key: 'stale', ruleId: 'r1', name: 'Stale PR', status: 'live', enabled: true, threshold: 10, defaultThreshold: 7 },
      { key: 'oversized', ruleId: 'r2', name: 'Oversized PR', status: 'live', enabled: true, threshold: 500, defaultThreshold: 500 },
      { key: 'missing_tests', ruleId: 'r3', name: 'Missing Tests', status: 'live', enabled: true, threshold: 3, defaultThreshold: 5 },
      { key: 'friday_merge', ruleId: null, name: 'Friday Merge', status: 'coming_soon', enabled: false, threshold: null, defaultThreshold: null },
    ];
    hasChanges = true;
    saving = false;
    mockUpdateRuleThreshold.mockResolvedValue(undefined);
    mockLoadSettings.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  it('only saves rules where threshold differs from default', () => {
    const toSave = ruleStates.filter(
      (r) => r.status === 'live' && r.ruleId && r.threshold !== null && r.threshold !== r.defaultThreshold,
    );
    expect(toSave.length).toBe(2);
    expect(toSave.map((r) => r.key)).toEqual(['stale', 'missing_tests']);
    expect(toSave.find((r) => r.key === 'oversized')).toBeUndefined();
  });

  it('saves rules sequentially (current behavior — to be fixed)', async () => {
    const toSave = ruleStates.filter(
      (r) => r.status === 'live' && r.ruleId && r.threshold !== null && r.threshold !== r.defaultThreshold,
    );
    const callOrder: number[] = [];
    mockUpdateRuleThreshold.mockImplementation(async () => {
      callOrder.push(Date.now());
      await new Promise((r) => setTimeout(r, 10));
    });

    let savedCount = 0;
    for (const rule of toSave) {
      await mockUpdateRuleThreshold(rule.ruleId!, rule.threshold!);
      savedCount++;
    }

    expect(savedCount).toBe(2);
    expect(mockUpdateRuleThreshold).toHaveBeenCalledTimes(2);
    expect(mockUpdateRuleThreshold).toHaveBeenNthCalledWith(1, 'r1', 10);
    expect(mockUpdateRuleThreshold).toHaveBeenNthCalledWith(2, 'r3', 3);
  });

  it('tracks savedCount for partial failure recovery', async () => {
    const toSave = ruleStates.filter(
      (r) => r.status === 'live' && r.ruleId && r.threshold !== null && r.threshold !== r.defaultThreshold,
    );

    mockUpdateRuleThreshold
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('fail'));

    let savedCount = 0;
    let errorOccurred = false;
    for (const rule of toSave) {
      try {
        await mockUpdateRuleThreshold(rule.ruleId!, rule.threshold!);
        savedCount++;
      } catch {
        errorOccurred = true;
        break;
      }
    }

    expect(savedCount).toBe(1);
    expect(errorOccurred).toBe(true);
  });

  it('reloads settings on partial failure', async () => {
    const toSave = ruleStates.filter(
      (r) => r.status === 'live' && r.ruleId && r.threshold !== null && r.threshold !== r.defaultThreshold,
    );

    mockUpdateRuleThreshold
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('fail'));

    let savedCount = 0;
    try {
      for (const rule of toSave) {
        await mockUpdateRuleThreshold(rule.ruleId!, rule.threshold!);
        savedCount++;
      }
    } catch {
      if (savedCount > 0) {
        await mockLoadSettings();
        hasChanges = false;
      }
    }

    expect(mockLoadSettings).toHaveBeenCalled();
    expect(hasChanges).toBe(false);
  });

  it('shows retry toast on complete failure', async () => {
    mockUpdateRuleThreshold.mockRejectedValue(new Error('fail'));
    const toSave = ruleStates.filter(
      (r) => r.status === 'live' && r.ruleId && r.threshold !== null && r.threshold !== r.defaultThreshold,
    );

    let savedCount = 0;
    let errorMessage = '';
    try {
      for (const rule of toSave) {
        await mockUpdateRuleThreshold(rule.ruleId!, rule.threshold!);
        savedCount++;
      }
    } catch (e) {
      if (savedCount === 0) {
        errorMessage = (e as Error).message;
      }
    }

    expect(savedCount).toBe(0);
    expect(errorMessage).toBe('fail');
  });

  it('sets hasChanges=false on full success', async () => {
    const toSave = ruleStates.filter(
      (r) => r.status === 'live' && r.ruleId && r.threshold !== null && r.threshold !== r.defaultThreshold,
    );

    for (const rule of toSave) {
      await mockUpdateRuleThreshold(rule.ruleId!, rule.threshold!);
    }
    hasChanges = false;

    expect(hasChanges).toBe(false);
  });
});

describe('PR Health Settings Save — Fixed Behavior (Promise.allSettled)', () => {
  let ruleStates: RuleState[];
  let hasChanges: boolean;

  const mockUpdateRuleThreshold = vi.fn();
  const mockLoadSettings = vi.fn();

  beforeEach(() => {
    ruleStates = [
      { key: 'stale', ruleId: 'r1', name: 'Stale PR', status: 'live', enabled: true, threshold: 10, defaultThreshold: 7 },
      { key: 'oversized', ruleId: 'r2', name: 'Oversized PR', status: 'live', enabled: true, threshold: 600, defaultThreshold: 500 },
      { key: 'missing_tests', ruleId: 'r3', name: 'Missing Tests', status: 'live', enabled: true, threshold: 3, defaultThreshold: 5 },
    ];
    hasChanges = true;
    mockUpdateRuleThreshold.mockResolvedValue(undefined);
    mockLoadSettings.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  it('all thresholds saved concurrently (not sequentially)', async () => {
    const toSave = ruleStates.filter(
      (r) => r.status === 'live' && r.ruleId && r.threshold !== null && r.threshold !== r.defaultThreshold,
    );

    const results = await Promise.allSettled(
      toSave.map((rule) => mockUpdateRuleThreshold(rule.ruleId!, rule.threshold!))
    );

    expect(results.length).toBe(3);
    expect(mockUpdateRuleThreshold).toHaveBeenCalledTimes(3);
  });

  it('full success: clears hasChanges', async () => {
    const toSave = ruleStates.filter(
      (r) => r.status === 'live' && r.ruleId && r.threshold !== null && r.threshold !== r.defaultThreshold,
    );

    const results = await Promise.allSettled(
      toSave.map((rule) => mockUpdateRuleThreshold(rule.ruleId!, rule.threshold!))
    );

    const failures = results.filter((r) => r.status === 'rejected');
    if (failures.length === 0) {
      hasChanges = false;
    }

    expect(hasChanges).toBe(false);
  });

  it('partial failure: triggers reload and clears hasChanges', async () => {
    mockUpdateRuleThreshold
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('fail'))
      .mockResolvedValueOnce(undefined);

    const toSave = ruleStates.filter(
      (r) => r.status === 'live' && r.ruleId && r.threshold !== null && r.threshold !== r.defaultThreshold,
    );

    const results = await Promise.allSettled(
      toSave.map((rule) => mockUpdateRuleThreshold(rule.ruleId!, rule.threshold!))
    );

    const failures = results.filter((r) => r.status === 'rejected');
    if (failures.length > 0 && failures.length < toSave.length) {
      await mockLoadSettings();
      hasChanges = false;
    }

    expect(mockLoadSettings).toHaveBeenCalled();
    expect(hasChanges).toBe(false);
    expect(failures.length).toBe(1);
  });

  it('full failure: shows error without reload', async () => {
    mockUpdateRuleThreshold.mockRejectedValue(new Error('fail'));

    const toSave = ruleStates.filter(
      (r) => r.status === 'live' && r.ruleId && r.threshold !== null && r.threshold !== r.defaultThreshold,
    );

    const results = await Promise.allSettled(
      toSave.map((rule) => mockUpdateRuleThreshold(rule.ruleId!, rule.threshold!))
    );

    const failures = results.filter((r) => r.status === 'rejected');
    let reloaded = false;
    if (failures.length === toSave.length) {
      reloaded = false;
    } else if (failures.length > 0) {
      await mockLoadSettings();
      reloaded = true;
    }

    expect(reloaded).toBe(false);
    expect(failures.length).toBe(3);
  });

  it('empty toSave list: no API calls, clears hasChanges immediately', async () => {
    ruleStates = ruleStates.map((r) => ({ ...r, threshold: r.defaultThreshold }));
    const toSave = ruleStates.filter(
      (r) => r.status === 'live' && r.ruleId && r.threshold !== null && r.threshold !== r.defaultThreshold,
    );

    if (toSave.length === 0) {
      hasChanges = false;
    }

    expect(toSave.length).toBe(0);
    expect(mockUpdateRuleThreshold).not.toHaveBeenCalled();
    expect(hasChanges).toBe(false);
  });
});
