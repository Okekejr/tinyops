'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { apiClient } from '@/lib/api-client';
import type { GitHubRepo } from '@tinyops/shared';

interface RepoError {
  type: 'expired' | 'rate_limited' | 'network' | 'unknown';
  message: string;
}

const CACHE_TTL = 5 * 60 * 1000;
const REPOS_PER_PAGE = 30;
const RECENT_REPOS_KEY = 'tinyops:recent-repos';
const MAX_RECENT = 5;

function getRecentRepos(): GitHubRepo[] {
  try {
    const raw = localStorage.getItem(RECENT_REPOS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveRecentRepo(repo: GitHubRepo) {
  const recent = getRecentRepos().filter((r) => r.id !== repo.id);
  recent.unshift(repo);
  localStorage.setItem(RECENT_REPOS_KEY, JSON.stringify(recent.slice(0, MAX_RECENT)));
}

function classifyError(err: Error): RepoError {
  const msg = err.message?.toLowerCase() ?? '';
  if (msg.includes('401') || msg.includes('403') || msg.includes('expired') || msg.includes('not connected'))
    return { type: 'expired', message: 'GitHub connection expired. Please reconnect.' };
  if (msg.includes('rate') || msg.includes('429'))
    return { type: 'rate_limited', message: 'GitHub API rate limit reached. Try again in a few minutes.' };
  if (msg.includes('fetch') || msg.includes('network') || msg.includes('aborted'))
    return { type: 'network', message: "Couldn't reach GitHub. Check your connection." };
  return { type: 'unknown', message: err.message };
}

export function useGitHubRepos() {
  const [repos, setRepos] = useState<GitHubRepo[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isSlow, setIsSlow] = useState(false);
  const [error, setError] = useState<RepoError | null>(null);
  const [search, setSearch] = useState('');
  const [hasMore, setHasMore] = useState(false);
  const [recentRepos, setRecentRepos] = useState<GitHubRepo[]>([]);

  const pageRef = useRef(1);
  const cacheRef = useRef<{ repos: GitHubRepo[]; fetchedAt: number } | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>();
  const slowTimerRef = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => {
    setRecentRepos(getRecentRepos());
  }, []);

  const fetchRepos = useCallback(async (page: number, searchQuery?: string, append = false) => {
    setIsLoading(true);
    setIsSlow(false);
    setError(null);

    slowTimerRef.current = setTimeout(() => setIsSlow(true), 3000);

    try {
      const result = await apiClient.getGitHubRepos({
        page,
        perPage: REPOS_PER_PAGE,
        search: searchQuery || undefined,
      });

      if (append) {
        setRepos((prev) => [...prev, ...result.repos]);
      } else {
        setRepos(result.repos);
      }
      setHasMore(result.hasMore);

      if (!searchQuery && page === 1) {
        cacheRef.current = { repos: result.repos, fetchedAt: Date.now() };
      }
    } catch (err) {
      const classified = classifyError(err as Error);
      if (classified.type === 'expired') {
        setRepos([]);
        setHasMore(false);
        cacheRef.current = null;
      }
      setError(classified);
    } finally {
      setIsLoading(false);
      setIsSlow(false);
      if (slowTimerRef.current) clearTimeout(slowTimerRef.current);
    }
  }, []);

  useEffect(() => {
    const cached = cacheRef.current;
    if (cached && Date.now() - cached.fetchedAt < CACHE_TTL) {
      setRepos(cached.repos);
      setHasMore(cached.repos.length >= REPOS_PER_PAGE);
      return;
    }
    fetchRepos(1);
  }, [fetchRepos]);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);

    if (!search) {
      const cached = cacheRef.current;
      if (cached && Date.now() - cached.fetchedAt < CACHE_TTL) {
        setRepos(cached.repos);
        setHasMore(cached.repos.length >= REPOS_PER_PAGE);
        return;
      }
      pageRef.current = 1;
      fetchRepos(1);
      return;
    }

    const cached = cacheRef.current?.repos ?? [];
    const localMatches = cached.filter((r) =>
      r.fullName.toLowerCase().includes(search.toLowerCase()),
    );
    if (localMatches.length >= 5) {
      setRepos(localMatches);
      setHasMore(false);
      return;
    }

    debounceRef.current = setTimeout(() => {
      pageRef.current = 1;
      fetchRepos(1, search);
    }, 300);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [search, fetchRepos]);

  const loadMore = useCallback(() => {
    if (isLoading || !hasMore) return;
    pageRef.current += 1;
    fetchRepos(pageRef.current, search || undefined, true);
  }, [isLoading, hasMore, search, fetchRepos]);

  const retry = useCallback(() => {
    pageRef.current = 1;
    fetchRepos(1, search || undefined);
  }, [search, fetchRepos]);

  const invalidateCache = useCallback(() => {
    cacheRef.current = null;
    pageRef.current = 1;
    setRepos([]);
    setHasMore(false);
    setError(null);
    fetchRepos(1);
  }, [fetchRepos]);

  useEffect(() => {
    const handler = () => invalidateCache();
    window.addEventListener('tinyops:integrations-changed', handler);
    return () => window.removeEventListener('tinyops:integrations-changed', handler);
  }, [invalidateCache]);

  const selectRepo = useCallback((repo: GitHubRepo) => {
    saveRecentRepo(repo);
    setRecentRepos(getRecentRepos());
  }, []);

  return {
    repos,
    isLoading,
    isSlow,
    error,
    search,
    setSearch,
    hasMore,
    loadMore,
    retry,
    recentRepos,
    selectRepo,
  };
}
