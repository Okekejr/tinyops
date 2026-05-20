function parseIntSafe(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = parseInt(raw, 10);
  return Number.isNaN(parsed) ? fallback : parsed;
}

function getFrontendUrl(): string {
  const url = process.env.FRONTEND_URL;
  if (!url) {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) {
      return 'http://localhost:3000';
    }
    throw new Error(
      'FRONTEND_URL environment variable is required. Set it to your frontend origin (e.g., https://app.tinyops.cc).',
    );
  }
  return url;
}

function getApiUrl(): string {
  return process.env.API_URL ?? getFrontendUrl().replace('://', '://api.');
}

interface StorageConfig {
  bucket: string;
  publicUrl: string;
  endpoint: string;
  accessKey: string;
  secretKey: string;
}

function getStorageConfig(): StorageConfig {
  return {
    bucket: process.env.STORAGE_BUCKET ?? '',
    publicUrl: process.env.STORAGE_PUBLIC_URL ?? '',
    endpoint: process.env.STORAGE_ENDPOINT ?? '',
    accessKey: process.env.STORAGE_ACCESS_KEY ?? '',
    secretKey: process.env.STORAGE_SECRET_KEY ?? '',
  };
}

function isStorageConfigured(): boolean {
  return !!(
    process.env.STORAGE_ENDPOINT &&
    process.env.STORAGE_BUCKET &&
    process.env.STORAGE_ACCESS_KEY &&
    process.env.STORAGE_SECRET_KEY &&
    process.env.STORAGE_PUBLIC_URL
  );
}

export const appConfig = {
  get frontendUrl(): string {
    return getFrontendUrl();
  },
  get apiUrl(): string {
    return getApiUrl();
  },
  get storage(): StorageConfig {
    return getStorageConfig();
  },
  get isStorageConfigured(): boolean {
    return isStorageConfigured();
  },
  get resendWebhookSecret(): string | undefined {
    return process.env.RESEND_WEBHOOK_SECRET;
  },
  get webhookQueueEnabled(): boolean {
    return process.env.WEBHOOK_QUEUE_ENABLED === 'true';
  },
  get openPrsFixDeployedAt(): string {
    return process.env.OPEN_PRS_FIX_DEPLOYED_AT ?? '2026-05-08T00:00:00Z';
  },
  get stripeSecretKey(): string | undefined {
    return process.env.STRIPE_SECRET_KEY;
  },
  get stripeWebhookSecret(): string | undefined {
    return process.env.STRIPE_WEBHOOK_SECRET;
  },
  get stripeProMonthlyPriceId(): string | undefined {
    return process.env.STRIPE_PRO_MONTHLY_PRICE_ID;
  },
  get stripeProAnnualPriceId(): string | undefined {
    return process.env.STRIPE_PRO_ANNUAL_PRICE_ID;
  },
  get stripeTeamMonthlyPriceId(): string | undefined {
    return process.env.STRIPE_TEAM_MONTHLY_PRICE_ID;
  },
  get stripeTeamAnnualPriceId(): string | undefined {
    return process.env.STRIPE_TEAM_ANNUAL_PRICE_ID;
  },
  get stripeBusinessMonthlyPriceId(): string | undefined {
    return process.env.STRIPE_BUSINESS_MONTHLY_PRICE_ID;
  },
  get stripeBusinessAnnualPriceId(): string | undefined {
    return process.env.STRIPE_BUSINESS_ANNUAL_PRICE_ID;
  },
  get isStripeConfigured(): boolean {
    return !!process.env.STRIPE_SECRET_KEY && !!process.env.STRIPE_WEBHOOK_SECRET;
  },
  get isEmailConfigured(): boolean {
    return !!(process.env.RESEND_API_KEY || process.env.EMAIL_API_KEY);
  },
  get nextAuthSecret(): string | undefined {
    return process.env.NEXTAUTH_SECRET;
  },
  get port(): number {
    const raw = process.env.PORT;
    if (!raw) return 3001;
    const parsed = parseInt(raw, 10);
    return Number.isNaN(parsed) ? 3001 : parsed;
  },
  get redisUrl(): string | undefined {
    return process.env.REDIS_URL;
  },
  get resendApiKey(): string | undefined {
    return process.env.RESEND_API_KEY;
  },
  get emailApiKey(): string | undefined {
    return process.env.EMAIL_API_KEY;
  },
  get encryptionKey(): string | undefined {
    return process.env.ENCRYPTION_KEY;
  },
  get containerMemoryLimitMb(): number {
    const raw = process.env.RAILWAY_MEMORY_LIMIT_MB;
    if (!raw) return 512;
    const parsed = parseInt(raw, 10);
    return Number.isNaN(parsed) ? 512 : parsed;
  },
  get awsBedrockRegion(): string {
    return process.env.AWS_BEDROCK_REGION ?? 'us-east-1';
  },
  get aiModel(): string {
    return process.env.AI_MODEL ?? 'us.anthropic.claude-haiku-4-5-20251001-v1:0';
  },
  get aiEnabled(): boolean {
    return process.env.AI_ENABLED === 'true';
  },
  get unsubscribeTokenTtlMs(): number {
    return 30 * 24 * 60 * 60 * 1000; // 30 days
  },
  http: Object.freeze({
    defaultTimeoutMs: 10_000,
    healthCheckTimeoutMs: 3_000,
    fileUploadTimeoutMs: 30_000,
  }),
  deadlines: Object.freeze({
    dunningSweepMs: parseIntSafe(process.env.DEADLINE_DUNNING_SWEEP_MS, 45_000),
    policyEvalMs: parseIntSafe(process.env.DEADLINE_POLICY_EVAL_MS, 30_000),
    githubStatusMs: parseIntSafe(process.env.DEADLINE_GITHUB_STATUS_MS, 30_000),
    gapWindowMs: parseIntSafe(process.env.DEADLINE_GAP_WINDOW_MS, 20_000),
    rulesAuditMs: parseIntSafe(process.env.DEADLINE_RULES_AUDIT_MS, 60_000),
    packActivationMs: parseIntSafe(process.env.DEADLINE_PACK_ACTIVATION_MS, 30_000),
    packDeactivationMs: parseIntSafe(process.env.DEADLINE_PACK_DEACTIVATION_MS, 30_000),
    packRestorationMs: parseIntSafe(process.env.DEADLINE_PACK_RESTORATION_MS, 60_000),
    deletionPerPrefixMs: parseIntSafe(process.env.DEADLINE_DELETION_PREFIX_MS, 120_000),
    exportExpiryMs: parseIntSafe(process.env.DEADLINE_EXPORT_EXPIRY_MS, 30_000),
  }),
  concurrency: Object.freeze({
    dunningOrgs: parseIntSafe(process.env.CONCURRENCY_DUNNING_ORGS, 5),
    githubStatus: parseIntSafe(process.env.CONCURRENCY_GITHUB_STATUS, 3),
    gapWindows: parseIntSafe(process.env.CONCURRENCY_GAP_WINDOWS, 5),
    rulesAudit: parseIntSafe(process.env.CONCURRENCY_RULES_AUDIT, 5),
    packDeactivation: parseIntSafe(process.env.CONCURRENCY_PACK_DEACTIVATION, 5),
    r2Deletion: parseIntSafe(process.env.CONCURRENCY_R2_DELETION, 10),
  }),
};

export interface ConfigValidationResult {
  valid: boolean;
  missing: string[];
  warnings: string[];
}

let configValidation: ConfigValidationResult | null = null;

export function validateRequiredConfig(): ConfigValidationResult {
  const isTest = process.env.NODE_ENV === 'test' || !!process.env.VITEST;
  const missing: string[] = [];
  const warnings: string[] = [];

  if (!isTest) {
    if (!process.env.FRONTEND_URL) missing.push('FRONTEND_URL');
    if (!process.env.DATABASE_URL) missing.push('DATABASE_URL');
    if (!process.env.NEXTAUTH_SECRET) missing.push('NEXTAUTH_SECRET');
  }

  if (!process.env.STRIPE_SECRET_KEY) warnings.push('STRIPE_SECRET_KEY');
  if (!process.env.STRIPE_WEBHOOK_SECRET) warnings.push('STRIPE_WEBHOOK_SECRET');

  if (!process.env.RESEND_API_KEY && !process.env.EMAIL_API_KEY) {
    warnings.push('RESEND_API_KEY or EMAIL_API_KEY (no email provider configured)');
  }

  const result = { valid: missing.length === 0, missing, warnings };
  configValidation = result;
  return result;
}

export function getConfigValidation(): ConfigValidationResult {
  if (!configValidation) {
    return { valid: true, missing: [], warnings: [] };
  }
  return configValidation;
}
