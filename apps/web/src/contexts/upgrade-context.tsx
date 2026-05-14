'use client';

import { createContext, useContext, useState, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';

interface UpgradeContextValue {
  justUpgraded: boolean;
  clearUpgraded: () => void;
}

const UpgradeContext = createContext<UpgradeContextValue>({
  justUpgraded: false,
  clearUpgraded: () => {},
});

export function UpgradeProvider({ children }: { children: React.ReactNode }) {
  const searchParams = useSearchParams();
  const [justUpgraded, setJustUpgraded] = useState(false);

  useEffect(() => {
    if (searchParams.get('status') === 'success') {
      setJustUpgraded(true);
      const timer = setTimeout(() => setJustUpgraded(false), 5000);
      return () => clearTimeout(timer);
    }
  }, [searchParams]);

  return (
    <UpgradeContext.Provider value={{ justUpgraded, clearUpgraded: () => setJustUpgraded(false) }}>
      {children}
    </UpgradeContext.Provider>
  );
}

export function useUpgradeContext() {
  return useContext(UpgradeContext);
}
