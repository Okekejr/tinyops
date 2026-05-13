export function sanitizeCallbackUrl(raw: string | null): string {
  if (!raw) return '/dashboard';
  try {
    let decoded = raw;
    let prev = '';
    while (decoded !== prev) {
      prev = decoded;
      decoded = decodeURIComponent(decoded);
    }
    if (decoded.startsWith('/') && !decoded.startsWith('//')) {
      return raw;
    }
  } catch {
    // malformed URI
  }
  return '/dashboard';
}
