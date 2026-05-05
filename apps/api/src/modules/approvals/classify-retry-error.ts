export function classifyRetryError(rawError: string): string {
  const lower = rawError.toLowerCase();

  if (lower.includes('econnrefused') || lower.includes('enotfound') || lower.includes('socket hang up'))
    return 'Could not reach the integration service. It may be temporarily unavailable.';

  if (lower.includes('timeout') || lower.includes('timedout'))
    return 'The action took too long to complete. Try again in a moment.';

  if (lower.includes('403') || lower.includes('forbidden') || lower.includes('insufficient_scope'))
    return 'Permission denied. Your integration credentials may have expired or lack the required scope.';

  if (lower.includes('401') || lower.includes('unauthorized'))
    return 'Authentication failed. Your integration token may need to be refreshed.';

  if (lower.includes('404') || lower.includes('not found'))
    return 'The target resource was not found. It may have been deleted or renamed.';

  if (lower.includes('rate limit') || lower.includes('429'))
    return 'Rate limit exceeded. Wait a few minutes before retrying.';

  return 'Something went wrong. If this continues after retrying, check your integration settings.';
}
