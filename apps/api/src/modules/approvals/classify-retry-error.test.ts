import { describe, it, expect } from 'vitest';
import { classifyRetryError } from './classify-retry-error';

describe('classifyRetryError', () => {
  it('classifies ECONNREFUSED as connection error', () => {
    expect(classifyRetryError('connect ECONNREFUSED 10.0.0.4:443'))
      .toBe('Could not reach the integration service. It may be temporarily unavailable.');
  });

  it('classifies ENOTFOUND as connection error', () => {
    expect(classifyRetryError('getaddrinfo ENOTFOUND api.github.com'))
      .toBe('Could not reach the integration service. It may be temporarily unavailable.');
  });

  it('classifies timeout errors', () => {
    expect(classifyRetryError('timeout of 30000ms exceeded'))
      .toBe('The action took too long to complete. Try again in a moment.');
  });

  it('classifies 403 as permission error', () => {
    expect(classifyRetryError('403 Forbidden: insufficient_scope'))
      .toBe('Permission denied. Your integration credentials may have expired or lack the required scope.');
  });

  it('classifies 401 as auth error', () => {
    expect(classifyRetryError('Request failed with status 401 Unauthorized'))
      .toBe('Authentication failed. Your integration token may need to be refreshed.');
  });

  it('classifies 404 as not-found error', () => {
    expect(classifyRetryError('404 Not Found: repository does not exist'))
      .toBe('The target resource was not found. It may have been deleted or renamed.');
  });

  it('classifies rate limit errors', () => {
    expect(classifyRetryError('API rate limit exceeded (429)'))
      .toBe('Rate limit exceeded. Wait a few minutes before retrying.');
  });

  it('returns generic message for unknown errors', () => {
    expect(classifyRetryError('something completely unknown'))
      .toBe('Something went wrong. If this continues after retrying, check your integration settings.');
  });
});
