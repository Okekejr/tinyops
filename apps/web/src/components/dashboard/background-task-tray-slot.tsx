'use client';

import { useBackgroundTasks } from '@/contexts/background-tasks-context';
import { BackgroundTaskTray } from './background-task-tray';

export function BackgroundTaskTraySlot() {
  const { tasks, removeTask } = useBackgroundTasks();
  return <BackgroundTaskTray tasks={tasks} onDismiss={removeTask} />;
}
