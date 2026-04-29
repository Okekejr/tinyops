'use client';

import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { CalendarClock, ArrowRight } from 'lucide-react';
import { PageTransition } from '@/components/ui/motion';
import { BusinessHoursEditor } from '@/components/schedules/business-hours-editor';
import { FreezeWindowList } from '@/components/schedules/freeze-window-list';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/lib/api-client';

export default function SchedulesPage() {
  const [hasConfig, setHasConfig] = useState<boolean | null>(null);

  useEffect(() => {
    Promise.all([
      apiClient.getBusinessHours(),
      apiClient.getFreezeWindows(),
    ]).then(([bh, fw]) => {
      setHasConfig(!!bh.schedule || fw.length > 0);
    }).catch((e) => { console.error(e); setHasConfig(true); });
  }, []);

  const [showEditor, setShowEditor] = useState(false);

  if (hasConfig === null) {
    return (
      <PageTransition>
        <div className="max-w-3xl">
          <div className="space-y-4 mt-8">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-12 rounded-lg bg-surface-secondary animate-pulse" />
            ))}
          </div>
        </div>
      </PageTransition>
    );
  }

  if (!hasConfig && !showEditor) {
    return (
      <PageTransition>
        <div className="max-w-3xl">
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4 }}
            >
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-accent/10 mb-5 mx-auto">
                <CalendarClock className="h-8 w-8 text-accent" />
              </div>
              <h2 className="text-lg font-semibold text-content-primary mb-2">Time-Aware Rules</h2>
              <p className="text-sm text-content-tertiary max-w-md mb-1">
                Tell TinyOps when you&apos;re working. Rules with time constraints will automatically
                pause outside your hours.
              </p>
              <p className="text-sm text-content-tertiary max-w-md mb-6">
                Deploy alerts won&apos;t fire at 3 AM and freeze windows hold during release deployments.
              </p>
              <Button onClick={() => setShowEditor(true)}>
                Set up business hours
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </motion.div>
          </div>
        </div>
      </PageTransition>
    );
  }

  return (
    <PageTransition>
      <div className="max-w-3xl">
        <div className="mb-8">
          <h2 className="text-lg font-semibold text-content-primary mb-1">Schedules</h2>
          <p className="text-sm text-content-tertiary">
            Control when your rules run. Set business hours and freeze windows, and your rules will automatically respect them.
          </p>
        </div>

        <section className="mb-12">
          <h3 className="text-sm font-medium text-content-primary mb-1">Business Hours</h3>
          <p className="text-xs text-content-tertiary mb-4">
            Define when your team is working. Rules with the &quot;business hours&quot; constraint will only run during these times.
          </p>
          <BusinessHoursEditor />
        </section>

        <section>
          <h3 className="text-sm font-medium text-content-primary mb-1">Freeze Windows</h3>
          <p className="text-xs text-content-tertiary mb-4">
            Temporarily pause rules during sensitive periods like deployments, holidays, or maintenance.
          </p>
          <FreezeWindowList />
        </section>
      </div>
    </PageTransition>
  );
}
