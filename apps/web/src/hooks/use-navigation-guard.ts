'use client';

import { useEffect, useRef } from 'react';

export function useNavigationGuard(
  isDirty: boolean,
  message = 'You have unsaved changes. Discard and leave?'
) {
  const dirtyRef = useRef(isDirty);
  dirtyRef.current = isDirty;

  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current) e.preventDefault();
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, []);

  useEffect(() => {
    const originalPush = window.history.pushState.bind(window.history);

    window.history.pushState = function (...args: Parameters<typeof originalPush>) {
      if (dirtyRef.current && !window.confirm(message)) return;
      return originalPush(...args);
    };

    return () => { window.history.pushState = originalPush; };
  }, [message]);

  useEffect(() => {
    const handler = () => {
      if (dirtyRef.current) {
        if (!window.confirm(message)) {
          window.history.replaceState(null, '', window.location.href);
        }
      }
    };
    window.addEventListener('popstate', handler);
    return () => window.removeEventListener('popstate', handler);
  }, [message]);
}
