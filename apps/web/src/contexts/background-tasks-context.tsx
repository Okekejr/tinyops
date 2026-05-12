'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { BackgroundTask } from '@/components/dashboard/background-task-tray';

interface BackgroundTasksContextValue {
  tasks: BackgroundTask[];
  addTask: (task: BackgroundTask) => void;
  updateTask: (id: string, updates: Partial<BackgroundTask>) => void;
  removeTask: (id: string) => void;
}

const BackgroundTasksContext = createContext<BackgroundTasksContextValue | null>(null);

export function BackgroundTasksProvider({ children }: { children: React.ReactNode }) {
  const [tasks, setTasks] = useState<BackgroundTask[]>([]);
  const dismissTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(() => {
    return () => { dismissTimers.current.forEach(clearTimeout); };
  }, []);

  const addTask = useCallback((task: BackgroundTask) => {
    setTasks((prev) => [...prev.filter((t) => t.id !== task.id), task]);
  }, []);

  const updateTask = useCallback((id: string, updates: Partial<BackgroundTask>) => {
    setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, ...updates } : t)));

    if (updates.status === 'completed') {
      const timer = setTimeout(() => {
        setTasks((prev) => prev.filter((t) => t.id !== id));
        dismissTimers.current.delete(id);
      }, 8_000);
      dismissTimers.current.set(id, timer);
    }
  }, []);

  const removeTask = useCallback((id: string) => {
    setTasks((prev) => prev.filter((t) => t.id !== id));
    const existing = dismissTimers.current.get(id);
    if (existing) { clearTimeout(existing); dismissTimers.current.delete(id); }
  }, []);

  return (
    <BackgroundTasksContext.Provider value={{ tasks, addTask, updateTask, removeTask }}>
      {children}
    </BackgroundTasksContext.Provider>
  );
}

export function useBackgroundTasks() {
  const ctx = useContext(BackgroundTasksContext);
  if (!ctx) throw new Error('useBackgroundTasks must be used within BackgroundTasksProvider');
  return ctx;
}
