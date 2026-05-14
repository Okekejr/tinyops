// SECURITY: flowState must NEVER contain tokens, credentials, or auth state.
// Only navigation state and non-sensitive config (repo names, thresholds, channel names).

const STORAGE_KEY = 'tinyops_onboarding_progress';
const STORAGE_VERSION = 1;
const TTL_MS = 72 * 60 * 60 * 1000; // 72 hours — covers Friday-to-Monday gap

const SENSITIVE_KEY_PATTERN = /token|secret|password|credential|apikey|apiSecret/i;

const TERMINAL_STEPS = ['success', 'applying', 'all-clear'];

function stripSensitiveKeys(state: Record<string, unknown>): Record<string, unknown> {
  const filtered: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(state)) {
    if (SENSITIVE_KEY_PATTERN.test(k)) continue;
    if (Array.isArray(v)) {
      filtered[k] = v.map((item) =>
        item !== null && typeof item === 'object' && !Array.isArray(item)
          ? stripSensitiveKeys(item as Record<string, unknown>)
          : item
      );
    } else if (v !== null && typeof v === 'object') {
      filtered[k] = stripSensitiveKeys(v as Record<string, unknown>);
    } else {
      filtered[k] = v;
    }
  }
  return filtered;
}

type PersistableView = 'pack' | 'custom' | 'scan';

export interface OnboardingProgressMeta {
  packName: string;
  stepLabel: string;
  totalSteps: number;
  currentStep: number;
  completedSummary: string;
}

export interface OnboardingProgress {
  version: number;
  savedAt: number;
  orgId: string;
  view: PersistableView;
  packId: string | null;
  flowState: Record<string, unknown>;
  meta: OnboardingProgressMeta;
}

type SavePayload = Omit<OnboardingProgress, 'version' | 'savedAt' | 'orgId'>;

function isValidShape(data: unknown): data is OnboardingProgress {
  if (!data || typeof data !== 'object') return false;
  const obj = data as Record<string, unknown>;
  return (
    typeof obj.version === 'number' &&
    typeof obj.savedAt === 'number' &&
    typeof obj.orgId === 'string' &&
    typeof obj.view === 'string' &&
    ['pack', 'custom', 'scan'].includes(obj.view as string) &&
    obj.meta != null &&
    typeof obj.meta === 'object' &&
    typeof (obj.meta as Record<string, unknown>).packName === 'string' &&
    typeof (obj.meta as Record<string, unknown>).stepLabel === 'string' &&
    typeof (obj.meta as Record<string, unknown>).totalSteps === 'number' &&
    typeof (obj.meta as Record<string, unknown>).currentStep === 'number' &&
    typeof (obj.meta as Record<string, unknown>).completedSummary === 'string' &&
    obj.flowState != null &&
    typeof obj.flowState === 'object'
  );
}

export function saveOnboardingProgress(
  orgId: string,
  progress: SavePayload,
): void {
  try {
    if (TERMINAL_STEPS.includes(progress.meta.stepLabel)) return;

    const data: OnboardingProgress = {
      ...progress,
      flowState: stripSensitiveKeys(progress.flowState),
      version: STORAGE_VERSION,
      savedAt: Date.now(),
      orgId,
    };

    if (!isValidShape(data)) return;

    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Silently handle QuotaExceededError, missing localStorage, etc.
  }
}

export function loadOnboardingProgress(
  orgId: string,
): OnboardingProgress | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;

    const data: unknown = JSON.parse(raw);

    if (!isValidShape(data)) {
      localStorage.removeItem(STORAGE_KEY);
      return null;
    }

    if (data.version !== STORAGE_VERSION) {
      localStorage.removeItem(STORAGE_KEY);
      return null;
    }

    if (data.orgId !== orgId) {
      return null;
    }

    if (Date.now() - data.savedAt > TTL_MS) {
      localStorage.removeItem(STORAGE_KEY);
      return null;
    }

    return data;
  } catch {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // localStorage completely unavailable
    }
    return null;
  }
}

export function clearOnboardingProgress(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Silently handle missing localStorage
  }
}
