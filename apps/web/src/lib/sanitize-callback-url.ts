const SAFE_PATH = /^\/[a-zA-Z0-9\-._~:/?#[\]@!$&'()*+,;=%]*$/;

export function sanitizeCallbackUrl(raw: string | null | undefined): string {
  const fallback = '/dashboard';
  if (!raw) return fallback;

  if (!raw.startsWith('/') || raw.startsWith('//')) return fallback;

  if (raw.includes('\\')) return fallback;

  try {
    const decoded = decodeURIComponent(raw);
    if (!decoded.startsWith('/') || decoded.startsWith('//')) return fallback;
    if (decoded.includes('\\')) return fallback;
    if (/[\r\n]/.test(decoded)) return fallback;
  } catch {
    return fallback;
  }

  if (!SAFE_PATH.test(raw)) return fallback;

  const lower = raw.toLowerCase();
  if (
    lower.includes('javascript:') ||
    lower.includes('data:') ||
    lower.includes('vbscript:')
  ) {
    return fallback;
  }

  return raw;
}
