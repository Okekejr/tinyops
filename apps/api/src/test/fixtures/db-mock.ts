export function createDbMock() {
  let queryResults: unknown[] = [];
  let queryIndex = 0;

  function nextResult() {
    const result = queryResults[queryIndex];
    queryIndex++;
    if (result instanceof Error) throw result;
    return result ?? [];
  }

  const createChain = (): Record<string, unknown> => {
    const chain: Record<string, unknown> = {};
    const terminal = () => {
      try {
        return Promise.resolve(nextResult());
      } catch (err) {
        return Promise.reject(err);
      }
    };
    const terminalOrChain = (..._args: unknown[]) => {
      const proxy = new Proxy(chain, {
        get(_, prop) {
          if (prop === 'then')
            return (...thenArgs: unknown[]) =>
              terminal().then(...(thenArgs as [never]));
          return chain[prop as string];
        },
      });
      return proxy;
    };

    for (const method of [
      'select',
      'from',
      'where',
      'orderBy',
      'groupBy',
      'insert',
      'values',
      'update',
      'set',
      'delete',
      'limit',
      'offset',
      'innerJoin',
      'onConflictDoUpdate',
      'onConflictDoNothing',
    ]) {
      chain[method] = terminalOrChain;
    }

    chain.returning = () => {
      const r = queryResults[queryIndex];
      queryIndex++;
      if (r instanceof Error) return Promise.reject(r);
      return Promise.resolve(r ?? []);
    };

    chain.execute = () => terminal();

    return chain;
  };

  return {
    getDb: () => createChain(),
    setResults: (results: unknown[]) => {
      queryResults = results;
      queryIndex = 0;
    },
    reset: () => {
      queryResults = [];
      queryIndex = 0;
    },
    getConsumedCount: () => queryIndex,
    getRemainingCount: () => queryResults.length - queryIndex,
  };
}

export function assertAllResultsConsumed(
  mock: ReturnType<typeof createDbMock>,
) {
  if (mock.getRemainingCount() > 0) {
    throw new Error(
      `Test finished with ${mock.getRemainingCount()} unconsumed DB mock results ` +
        `(consumed ${mock.getConsumedCount()}). This indicates a dead code path or wrong assumption.`,
    );
  }
}
