import { describe, it, expect } from 'vitest';
import { detectDuplicates, type BillingEvent } from './detect-duplicates';

function makeEvent(overrides: Partial<BillingEvent> & { id: number }): BillingEvent {
  return {
    eventType: 'payment.succeeded',
    description: 'Payment received — subscription restored',
    createdAt: '2026-05-01T12:00:00Z',
    stripeEventId: null,
    ...overrides,
  };
}

describe('detectDuplicates', () => {
  it('returns empty groups for empty events', () => {
    expect(detectDuplicates([])).toEqual([]);
  });

  it('returns single group with no duplicates for single event', () => {
    const events = [makeEvent({ id: 1 })];
    const groups = detectDuplicates(events);
    expect(groups).toHaveLength(1);
    expect(groups[0].primary.id).toBe(1);
    expect(groups[0].duplicates).toHaveLength(0);
  });

  it('does not group events with no duplicates', () => {
    const events = [
      makeEvent({ id: 1, eventType: 'checkout.completed', description: 'Plan upgraded to pro' }),
      makeEvent({ id: 2, eventType: 'payment.succeeded', description: 'Payment received' }),
      makeEvent({ id: 3, eventType: 'subscription.deleted', description: 'Subscription canceled' }),
    ];
    const groups = detectDuplicates(events);
    expect(groups).toHaveLength(3);
    expect(groups.every(g => g.duplicates.length === 0)).toBe(true);
  });

  it('groups events with matching stripeEventId', () => {
    const events = [
      makeEvent({ id: 1, stripeEventId: 'evt_123', createdAt: '2026-05-01T12:00:00Z' }),
      makeEvent({ id: 2, stripeEventId: 'evt_123', createdAt: '2026-05-01T12:01:00Z' }),
    ];
    const groups = detectDuplicates(events);
    expect(groups).toHaveLength(1);
    expect(groups[0].primary.id).toBe(1);
    expect(groups[0].duplicates).toHaveLength(1);
    expect(groups[0].duplicates[0].id).toBe(2);
  });

  it('does not group events with different stripeEventIds', () => {
    const events = [
      makeEvent({ id: 1, stripeEventId: 'evt_123' }),
      makeEvent({ id: 2, stripeEventId: 'evt_456' }),
    ];
    const groups = detectDuplicates(events);
    expect(groups).toHaveLength(2);
  });

  it('fuzzy-groups null-stripeEventId events with same type and description within 5 min', () => {
    const events = [
      makeEvent({ id: 1, stripeEventId: null, createdAt: '2026-05-01T12:00:00Z' }),
      makeEvent({ id: 2, stripeEventId: null, createdAt: '2026-05-01T12:03:00Z' }),
    ];
    const groups = detectDuplicates(events);
    expect(groups).toHaveLength(1);
    expect(groups[0].duplicates).toHaveLength(1);
  });

  it('does not fuzzy-group events with different descriptions', () => {
    const events = [
      makeEvent({ id: 1, stripeEventId: null, description: 'Payment failed (attempt 1)', createdAt: '2026-05-01T12:00:00Z' }),
      makeEvent({ id: 2, stripeEventId: null, description: 'Payment failed (attempt 2)', createdAt: '2026-05-01T12:02:00Z' }),
    ];
    const groups = detectDuplicates(events);
    expect(groups).toHaveLength(2);
  });

  it('does not fuzzy-group events with different eventTypes', () => {
    const events = [
      makeEvent({ id: 1, stripeEventId: null, eventType: 'payment.failed', createdAt: '2026-05-01T12:00:00Z' }),
      makeEvent({ id: 2, stripeEventId: null, eventType: 'payment.succeeded', createdAt: '2026-05-01T12:02:00Z' }),
    ];
    const groups = detectDuplicates(events);
    expect(groups).toHaveLength(2);
  });

  it('does not fuzzy-group events more than 5 minutes apart', () => {
    const events = [
      makeEvent({ id: 1, stripeEventId: null, createdAt: '2026-05-01T12:00:00Z' }),
      makeEvent({ id: 2, stripeEventId: null, createdAt: '2026-05-01T12:06:00Z' }),
    ];
    const groups = detectDuplicates(events);
    expect(groups).toHaveLength(2);
  });

  it('chains 3+ retries when each is within 5 min of previous', () => {
    const events = [
      makeEvent({ id: 1, stripeEventId: null, createdAt: '2026-05-01T12:00:00Z' }),
      makeEvent({ id: 2, stripeEventId: null, createdAt: '2026-05-01T12:04:00Z' }),
      makeEvent({ id: 3, stripeEventId: null, createdAt: '2026-05-01T12:08:00Z' }),
    ];
    const groups = detectDuplicates(events);
    expect(groups).toHaveLength(1);
    expect(groups[0].duplicates).toHaveLength(2);
  });

  it('chains 3+ retries even when first and last are >5 min apart', () => {
    const events = [
      makeEvent({ id: 1, stripeEventId: null, createdAt: '2026-05-01T12:00:00Z' }),
      makeEvent({ id: 2, stripeEventId: null, createdAt: '2026-05-01T12:04:30Z' }),
      makeEvent({ id: 3, stripeEventId: null, createdAt: '2026-05-01T12:09:00Z' }),
    ];
    const groups = detectDuplicates(events);
    expect(groups).toHaveLength(1);
    expect(groups[0].duplicates).toHaveLength(2);
  });

  it('does not apply fuzzy match when event has a stripeEventId', () => {
    const events = [
      makeEvent({ id: 1, stripeEventId: 'evt_aaa', createdAt: '2026-05-01T12:00:00Z' }),
      makeEvent({ id: 2, stripeEventId: 'evt_bbb', createdAt: '2026-05-01T12:01:00Z' }),
    ];
    const groups = detectDuplicates(events);
    expect(groups).toHaveLength(2);
  });
});
