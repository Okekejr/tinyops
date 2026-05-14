import { describe, it, expect } from 'vitest';
import * as handlers from './handlers.js';

describe('MCP tool handlers', () => {
  it('exports all 12 handlers', () => {
    const exported = Object.keys(handlers);
    expect(exported).toHaveLength(12);
    expect(exported).toContain('listRules');
    expect(exported).toContain('getRule');
    expect(exported).toContain('createRule');
    expect(exported).toContain('deleteRule');
  });
});
