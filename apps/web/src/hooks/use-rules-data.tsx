'use client';

import { createContext, useContext, useState, useEffect, useCallback, useRef, type ReactNode } from 'react';
import { type ScheduleGuard, type RuleMode, type RuleStatus } from '@tinyops/shared';
import { apiClient } from '@/lib/api-client';
import { getRuleRepo } from '@/lib/rule-utils';

export interface RuleData {
  name: string;
  id: string;
  scheduleGuard: ScheduleGuard | null;
  mode: RuleMode;
  lastStatus: RuleStatus | null;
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
  const abortRef = useRef<AbortController | null>(null);
  const retryCountRef = useRef(0);
  const retryTimerRef = useRef<NodeJS.Timeout>();
  const mountedRef = useRef(true);

  const fetchRules = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);

    try {
      const res = await apiClient.getRules({ signal: controller.signal });
      if (!mountedRef.current) return;
      const rules = res.data ?? [];
      const map = new Map<string, RuleData>();
      for (const r of rules) {
        map.set(r.id, {
          name: r.name,
          id: r.id,
          scheduleGuard: r.scheduleGuard ?? null,
          mode: r.mode ?? 'live',
          lastStatus: r.lastStatus ?? null,
          repo: getRuleRepo(r),
        });
      }
      setRuleMap(map);
      setError(false);
      setLoading(false);
      lastFetchRef.current = Date.now();
      retryCountRef.current = 0;
    } catch (e) {
      if ((e as Error).name === 'AbortError' || !mountedRef.current) return;
      setLoading(false);
      if (retryCountRef.current < 3) {
        retryCountRef.current++;
        const delay = Math.min(1000 * Math.pow(2, retryCountRef.current), 10000);
        retryTimerRef.current = setTimeout(() => {
          if (mountedRef.current) fetchRules();
        }, delay);
        setLoading(true);
      } else {
        setError(true);
      }
    }
  }, []);

  const refetch = useCallback(() => {
    retryCountRef.current = 0;
    clearTimeout(retryTimerRef.current);
    fetchRules();
  }, [fetchRules]);

  useEffect(() => {
    mountedRef.current = true;
    fetchRules();
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      clearTimeout(retryTimerRef.current);
    };
  }, [fetchRules]);

  useEffect(() => {
    const onFocus = () => {
      if (Date.now() - lastFetchRef.current > REFETCH_TTL_MS) fetchRules();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [fetchRules]);

  useEffect(() => {
    const onIntegrationsChanged = () => fetchRules();
    window.addEventListener('tinyops:integrations-changed', onIntegrationsChanged);
    return () => window.removeEventListener('tinyops:integrations-changed', onIntegrationsChanged);
  }, [fetchRules]);

  const getName = useCallback((ruleId: string): string => {
    if (!ruleId) return 'Unknown';
    const rule = ruleMap.get(ruleId);
    if (rule) return rule.name;
    return ruleId.length > 8 ? `${ruleId.slice(0, 8)}...` : ruleId;
  }, [ruleMap]);

  return (
    <RulesDataContext.Provider value={{ getName, loading, error, ruleMap, refetch }}>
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
