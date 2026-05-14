import picomatch from 'picomatch';
import { GLOB_PATTERN_MAX_LENGTH, normalizeGlobPattern, validateGlobSyntax } from '@tinyops/shared';

export { GLOB_PATTERN_MAX_LENGTH };

export type PatternValidationResult = {
  valid: boolean;
  warning?: string;
  error?: string;
  normalized: string;
};

export function validatePattern(pattern: string): PatternValidationResult {
  const normalized = normalizeGlobPattern(pattern);

  if (pattern.length > GLOB_PATTERN_MAX_LENGTH) {
    return {
      valid: false,
      error: `Pattern must be under ${GLOB_PATTERN_MAX_LENGTH} characters. Try splitting into multiple rules with shorter patterns.`,
      normalized,
    };
  }

  const syntax = validateGlobSyntax(pattern);
  if (!syntax.valid) {
    return {
      valid: false,
      error: syntax.error ?? 'Invalid pattern syntax',
      normalized,
    };
  }

  if (pattern !== normalized) {
    return {
      valid: true,
      warning: `"${pattern}" was simplified to "${normalized}" (extra * characters removed)`,
      normalized,
    };
  }

  return { valid: true, normalized };
}

export function getPatternExamples(pattern: string): string[] {
  if (!pattern.trim()) return [];
  try {
    const normalized = normalizeGlobPattern(pattern);
    const matcher = picomatch(normalized, { dot: true, matchBase: !normalized.includes('/') });
    const isMatch = (v: string) => matcher(v);
    const candidates = [
      'src/index.ts',
      'src/utils/helpers.ts',
      'src/components/Button.test.tsx',
      'package.json',
      'README.md',
      '.env.local',
      'apps/api/src/main.ts',
      'tests/unit/auth.test.ts',
      'dist/bundle.js',
      'docs/guide.md',
      'main.py',
      'services/auth/middleware.go',
      'infra/deploy.tf',
      'styles/globals.css',
      'Dockerfile',
      'chart.yaml',
      'android/app/build.gradle',
    ];
    return candidates.filter(isMatch).slice(0, 3);
  } catch {
    return [];
  }
}
