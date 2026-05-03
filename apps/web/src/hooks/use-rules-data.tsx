'use client';

import { createContext, useContext, useState, useEffect, useCallback, useRef, type ReactNode } from 'react';
import { apiClient } from '@/lib/api-client';
import { getRuleRepo } from '@/lib/rule-utils';

export interface RuleData {
  name: string;
  id: string;
  scheduleGuard: unknown;
  mode: string;
  lastStatus: string | null;
  repo: string | null;
}

interface RulesDataContextValue {
  getName: (ruleId: string) => string;
  loading: boolean;
  error: boolean;
  ruleMap: Map<string, RuleData>;
  refetch: () => void;
}

const RulesDataContext = createContext<RulesDataContextValue | null>(null);

const REFETCH_TTL_MS = 5 * 60 * 1000;

export function RulesDataProvider({ children }: { children: ReactNode }) {
  const [ruleMap, setRuleMap] = useState<Map<string, RuleData>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const lastFetchRef = useRef(0);

  const fetchRules = useCallback(() => {
    setLoading(true);
    setError(false);
    apiClient.getRules()
      .then((res) => {
        const map = new Map<string, RuleData>();
        for (const r of res.data ?? []) {
          map.set(r.id, {
            name: r.name,
            id: r.id,
            scheduleGuard: (r as unknown as { scheduleGuard: unknown }).scheduleGuard ?? null,
            mode: (r as unknown as { mode: string }).mode ?? 'live',
            lastStatus: (r as unknown as { lastStatus: string | null }).lastStatus ?? null,
            repo: getRuleRepo(r as unknown as { conditionConfig?: unknown; actionConfig?: unknown }),
          });
        }
        setRuleMap(map);
        lastFetchRef.current = Date.now();
      })
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    fetchRules();
  }, [fetchRules]);

  useEffect(() => {
    const handleFocus = () => {
      if (Date.now() - lastFetchRef.current > REFETCH_TTL_MS) {
        fetchRules();
      }
    };
    window.addEventListener('focus', handleFocus);
    window.addEventListener('tinyops:integrations-changed', fetchRules);
    return () => {
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('tinyops:integrations-changed', fetchRules);
    };
  }, [fetchRules]);

  const getName = useCallback((ruleId: string): string => {
    if (!ruleId) return 'Unknown';
    const rule = ruleMap.get(ruleId);
    if (rule) return rule.name;
    return ruleId.length > 8 ? `${ruleId.slice(0, 8)}...` : ruleId;
  }, [ruleMap]);

  return (
    <RulesDataContext.Provider value={{ getName, loading, error, ruleMap, refetch: fetchRules }}>
      {children}
    </RulesDataContext.Provider>
  );
}

export function useRulesData(): RulesDataContextValue {
  const ctx = useContext(RulesDataContext);
  if (!ctx) {
    return {
      getName: (id: string) => (id.length > 8 ? `${id.slice(0, 8)}...` : id),
      loading: false,
      error: true,
      ruleMap: new Map(),
      refetch: () => {},
    };
  }
  return ctx;
}
