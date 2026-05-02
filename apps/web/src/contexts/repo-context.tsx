'use client';

import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
  type ReactNode,
} from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { toast } from 'sonner';
import { useGitHubRepos } from '@/hooks/use-github-repos';
import type { GitHubRepo } from '@tinyops/shared';

interface RepoContextValue {
  activeRepo: string | null;
  setRepo: (repo: string | null) => void;
  isRepoScoped: boolean;
  isValidating: boolean;
  repos: GitHubRepo[];
  recentRepos: GitHubRepo[];
  isLoadingRepos: boolean;
}

const RepoContext = createContext<RepoContextValue>({
  activeRepo: null,
  setRepo: () => {},
  isRepoScoped: false,
  isValidating: true,
  repos: [],
  recentRepos: [],
  isLoadingRepos: true,
});

const STORAGE_KEY = 'tinyops:active-repo';

const ORG_WIDE_PATHS = [
  '/settings',
  '/schedules',
  '/team',
  '/integrations',
  '/approvals',
  '/audit-log',
  '/notifications',
];

function readStoredRepo(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(STORAGE_KEY) || null;
}

export function RepoProvider({ children }: { children: ReactNode }) {
  const [activeRepo, setActiveRepo] = useState<string | null>(readStoredRepo);
  const [isValidating, setIsValidating] = useState(true);
  const router = useRouter();
  const pathname = usePathname();
  const lastCrossTabSync = useRef(0);
  const hasValidated = useRef(false);

  const {
    repos,
    recentRepos,
    isLoading: isLoadingRepos,
    error: reposError,
    selectRepo,
  } = useGitHubRepos();

  const updateUrl = useCallback(
    (repo: string | null) => {
      const params = new URLSearchParams(window.location.search);
      if (repo) {
        params.set('repo', repo);
      } else {
        params.delete('repo');
      }
      const qs = params.toString();
      router.replace(`${pathname}${qs ? `?${qs}` : ''}`, { scroll: false });
    },
    [router, pathname],
  );

  const setRepo = useCallback(
    (repo: string | null) => {
      setActiveRepo(repo);
      if (repo) {
        localStorage.setItem(STORAGE_KEY, repo);
        const repoObj = repos.find((r) => r.fullName === repo);
        if (repoObj) selectRepo(repoObj);
      } else {
        localStorage.removeItem(STORAGE_KEY);
      }
      updateUrl(repo);
    },
    [updateUrl, repos, selectRepo],
  );

  // On mount: read URL ?repo= param for shared links
  useEffect(() => {
    const urlRepo = new URLSearchParams(window.location.search).get('repo');
    if (urlRepo && urlRepo !== activeRepo) {
      setActiveRepo(urlRepo);
      localStorage.setItem(STORAGE_KEY, urlRepo);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Stale repo validation — waits until repos have loaded
  useEffect(() => {
    if (isLoadingRepos || hasValidated.current) return;

    hasValidated.current = true;

    if (!activeRepo) {
      setIsValidating(false);
      return;
    }

    if (reposError) {
      setIsValidating(false);
      return;
    }

    const exists = repos.some((r) => r.fullName === activeRepo);
    if (!exists && repos.length > 0) {
      toast.error('This repo is no longer connected', {
        description: `"${activeRepo}" was removed or you lost access. Showing all repositories.`,
      });
      setActiveRepo(null);
      localStorage.removeItem(STORAGE_KEY);
      updateUrl(null);
    }

    setIsValidating(false);
  }, [isLoadingRepos, repos, reposError, activeRepo, updateUrl]);

  // Cross-tab sync via storage events (rate-limited)
  useEffect(() => {
    const handler = (e: StorageEvent) => {
      if (e.key !== STORAGE_KEY) return;

      const now = Date.now();
      if (now - lastCrossTabSync.current < 10_000) return;
      lastCrossTabSync.current = now;

      const newRepo = e.newValue || null;
      setActiveRepo(newRepo);
    };

    window.addEventListener('storage', handler);
    return () => window.removeEventListener('storage', handler);
  }, []);

  const isRepoScoped = activeRepo !== null;
  const isOrgWidePage = ORG_WIDE_PATHS.some((p) => pathname.startsWith(p));

  return (
    <RepoContext.Provider
      value={{
        activeRepo,
        setRepo,
        isRepoScoped,
        isValidating,
        repos,
        recentRepos,
        isLoadingRepos,
      }}
    >
      {children}
    </RepoContext.Provider>
  );
}

export function useRepoContext() {
  return useContext(RepoContext);
}

export { ORG_WIDE_PATHS };
