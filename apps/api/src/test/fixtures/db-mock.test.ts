import { describe, it, expect } from 'vitest';
import { createDbMock, assertAllResultsConsumed } from './db-mock';

describe('createDbMock', () => {
  it('returns queued results in sequence when 3 results queued and 3 queries execute', async () => {
    const mock = createDbMock();
    mock.setResults([[{ id: 1 }], [{ id: 2 }], [{ id: 3 }]]);

    const db = mock.getDb() as any;
    const r1 = await db.select().from('t').where('c');
    const r2 = await db.select().from('t').where('c');
    const r3 = await db.select().from('t').where('c');

    expect(r1).toEqual([{ id: 1 }]);
    expect(r2).toEqual([{ id: 2 }]);
    expect(r3).toEqual([{ id: 3 }]);
  });

  it('returns empty array when no results are queued and a query executes', async () => {
    const mock = createDbMock();
    const db = mock.getDb() as any;

    const result = await db.select().from('t');

    expect(result).toEqual([]);
  });

  it('throws the queued Error when an Error instance is in the result queue', async () => {
    const mock = createDbMock();
    mock.setResults([[], new Error('DB connection failed')]);

    const db = mock.getDb() as any;
    await db.select().from('t');

    await expect(db.select().from('t2')).rejects.toThrow('DB connection failed');
  });

  it('returns result after chained .select().from().where().limit().orderBy().groupBy() calls', async () => {
    const mock = createDbMock();
    mock.setResults([[{ count: 5 }]]);

    const db = mock.getDb() as any;
    const result = await db.select().from('t').where('c').limit(10).orderBy('col').groupBy('g');

    expect(result).toEqual([{ count: 5 }]);
  });

  it('returns result from .insert().values().returning() chain', async () => {
    const mock = createDbMock();
    mock.setResults([[{ id: 'new-1' }]]);

    const db = mock.getDb() as any;
    const result = await db.insert('t').values({ name: 'test' }).returning();

    expect(result).toEqual([{ id: 'new-1' }]);
  });

  it('resets queryIndex to 0 and clears results when reset() is called', () => {
    const mock = createDbMock();
    mock.setResults([[{ id: 1 }], [{ id: 2 }]]);

    mock.reset();

    expect(mock.getConsumedCount()).toBe(0);
    expect(mock.getRemainingCount()).toBe(0);
  });

  it('reports correct consumed and remaining counts via getConsumedCount/getRemainingCount', async () => {
    const mock = createDbMock();
    mock.setResults([[{ id: 1 }], [{ id: 2 }], [{ id: 3 }]]);

    const db = mock.getDb() as any;
    await db.select().from('t');
    await db.select().from('t');

    expect(mock.getConsumedCount()).toBe(2);
    expect(mock.getRemainingCount()).toBe(1);
  });

  it('assertAllResultsConsumed throws when results remain unconsumed', async () => {
    const mock = createDbMock();
    mock.setResults([[{ id: 1 }], [{ id: 2 }]]);

    const db = mock.getDb() as any;
    await db.select().from('t');

    expect(() => assertAllResultsConsumed(mock)).toThrow(
      /1 unconsumed DB mock results.*consumed 1/,
    );
  });

  it('assertAllResultsConsumed succeeds when all results consumed', async () => {
    const mock = createDbMock();
    mock.setResults([[{ id: 1 }]]);

    const db = mock.getDb() as any;
    await db.select().from('t');

    expect(() => assertAllResultsConsumed(mock)).not.toThrow();
  });

  it('supports non-array results for rowCount returns', async () => {
    const mock = createDbMock();
    mock.setResults([{ rowCount: 3 }]);

    const db = mock.getDb() as any;
    const result = await db.update('t').set({ status: 'done' }).where('c');

    expect(result).toEqual({ rowCount: 3 });
  });
});
