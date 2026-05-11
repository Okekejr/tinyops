import picomatch from 'picomatch';

export const GLOB_PATTERN_MAX_LENGTH = 200;
export const GLOB_OPERATORS = ['matches', 'any_match', 'none_match'] as const;
export type GlobOperator = (typeof GLOB_OPERATORS)[number];

export function isGlobOperator(operator: string): boolean {
  return (GLOB_OPERATORS as readonly string[]).includes(operator);
}

export function normalizeGlobPattern(pattern: string): string {
  return pattern.replace(/\*{2,}/g, '**');
}

export function createGlobMatcher(pattern: string): (value: string) => boolean {
  if (!pattern || pattern.length > GLOB_PATTERN_MAX_LENGTH) return () => false;
  const normalized = normalizeGlobPattern(pattern);
  return picomatch(normalized, { dot: true, matchBase: !normalized.includes('/') });
}

export function validateGlobSyntax(pattern: string): { valid: boolean; error?: string } {
  if (!pattern) return { valid: false, error: 'Pattern cannot be empty' };
  try {
    picomatch(normalizeGlobPattern(pattern), { strictBrackets: true });
    return { valid: true };
  } catch (err) {
    const raw = err instanceof Error ? err.message : '';
    const friendly = raw.includes(']')
      ? 'Unmatched bracket — every [ needs a closing ]'
      : raw.includes('}')
        ? 'Unmatched brace — every { needs a closing }'
        : raw.includes(')')
          ? 'Unmatched parenthesis — every ( needs a closing )'
          : 'Invalid pattern syntax';
    return { valid: false, error: friendly };
  }
}
