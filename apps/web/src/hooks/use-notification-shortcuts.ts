'use client';

import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import type { GroupedNotification } from '@/lib/group-notifications';
import { toast } from 'sonner';

export function useNotificationShortcuts({
  groups,
  focusedIndex,
  setFocusedIndex,
  category,
  page,
  setPage,
  totalPages,
  markRead,
  markCategoryRead,
  refetch,
}: {
  groups: GroupedNotification[];
  focusedIndex: number;
  setFocusedIndex: React.Dispatch<React.SetStateAction<number>>;
  category: string;
  page: number;
  setPage: React.Dispatch<React.SetStateAction<number>>;
  totalPages: number;
  markRead: (ids: string[]) => void;
  markCategoryRead: (cat: string) => Promise<{ updated: number }>;
  refetch: () => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const groupsRef = useRef(groups);
  groupsRef.current = groups;
  const focusedRef = useRef(focusedIndex);
  focusedRef.current = focusedIndex;

  useEffect(() => {
    if (!pathname.startsWith('/notifications')) return;

    const handler = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      )
        return;
      const g = groupsRef.current;
      const fi = focusedRef.current;

      switch (e.key) {
        case 'j':
          e.preventDefault();
          e.stopImmediatePropagation();
          if (fi >= g.length - 1 && page < totalPages - 1) {
            setPage((p) => p + 1);
            setFocusedIndex(0);
          } else {
            setFocusedIndex((i) => Math.min(i + 1, g.length - 1));
          }
          break;
        case 'k':
          e.preventDefault();
          e.stopImmediatePropagation();
          setFocusedIndex((i) => Math.max(i - 1, 0));
          break;
        case 'r':
          if (!e.shiftKey && fi >= 0 && fi < g.length) {
            e.preventDefault();
            e.stopImmediatePropagation();
            const group = g[fi];
            if (group.hasUnread) {
              markRead(group.items.map((n) => n.id));
            }
          }
          break;
        case 'R':
          if (e.shiftKey && category !== 'all') {
            e.preventDefault();
            e.stopImmediatePropagation();
            markCategoryRead(category)
              .then(() => refetch())
              .catch(() =>
                toast.error('Could not mark category as read. Try again.'),
              );
          }
          break;
        case 'Enter':
          if (fi >= 0 && fi < g.length) {
            e.preventDefault();
            e.stopImmediatePropagation();
            const url = g[fi].latest.actionUrl;
            if (url) router.push(url);
          }
          break;
        case 'n':
          if (page < totalPages - 1) {
            e.preventDefault();
            e.stopImmediatePropagation();
            setPage((p) => p + 1);
            setFocusedIndex(0);
          }
          break;
        case 'p':
          if (page > 0) {
            e.preventDefault();
            e.stopImmediatePropagation();
            setPage((p) => p - 1);
            setFocusedIndex(0);
          }
          break;
      }
    };

    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [
    pathname,
    category,
    page,
    totalPages,
    markRead,
    markCategoryRead,
    refetch,
    router,
    setFocusedIndex,
    setPage,
  ]);
}
