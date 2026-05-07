'use client';

import { createContext, useContext, useState, useCallback, type ReactNode } from 'react';

interface OrgDeletionBlockerState {
  visible: boolean;
  message: string | null;
  show: (message: string) => void;
  hide: () => void;
}

const OrgDeletionBlockerContext = createContext<OrgDeletionBlockerState>({
  visible: false,
  message: null,
  show: () => {},
  hide: () => {},
});

export function OrgDeletionBlockerProvider({ children }: { children: ReactNode }) {
  const [visible, setVisible] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const show = useCallback((msg: string) => {
    setMessage(msg);
    setVisible(true);
  }, []);

  const hide = useCallback(() => {
    setVisible(false);
    setMessage(null);
  }, []);

  return (
    <OrgDeletionBlockerContext.Provider value={{ visible, message, show, hide }}>
      {children}
    </OrgDeletionBlockerContext.Provider>
  );
}

export function useOrgDeletionBlocker() {
  return useContext(OrgDeletionBlockerContext);
}
