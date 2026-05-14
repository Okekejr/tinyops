'use client';

import { Suspense, useState, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { CalendarClock, ArrowRight, RefreshCw } from 'lucide-react';
import { PageTransition } from '@/components/ui/motion';
import { StatusPulse } from '@/components/ui/status-pulse';
import { InfoTooltip } from '@/components/ui/info-tooltip';
import { InlineError } from '@/components/ui/inline-error';
import { StaleDataBanner } from '@/components/ui/stale-indicator';
import { showErrorToast } from '@/lib/error-toast';
import { toast } from 'sonner';
import { BusinessHoursEditor } from '@/components/schedules/business-hours-editor';
import { FreezeWindowList } from '@/components/schedules/freeze-window-list';
import { ScheduleTimeline } from '@/components/schedules/schedule-timeline';
import { PageHeader } from '@/components/ui/page-header';
import { Button } from '@/components/ui/button';
import { FeatureCallout } from '@/components/dashboard/feature-callout';
import { useOperationsHealth } from '@/contexts/operations-health-context';
import { apiClient } from '@/lib/api-client';
import type { FreezeWindow } from '@tinyops/shared';

export default function SchedulesPage() {
  return (
    <Suspense fallback={null}>
      <SchedulesPageContent />
    </Suspense>
  );
}

function formatTimeRemaining(dateStr: string | undefined): string {
  if (!dateStr) return '';
  const ms = new Date(dateStr).getTime() - Date.now();
  if (ms <= 0) return 'ending now';
  const hours = Math.floor(ms / 3_600_000);
  const mins = Math.floor((ms % 3_600_000) / 60_000);
  if (hours > 24) return `in ${Math.floor(hours / 24)}d ${hours % 24}h`;
  if (hours > 0) return `in ${hours}h ${mins}m`;
  return `in ${mins}m`;
}

function SchedulerStatusCards({ currentState, timezone }: {
  currentState: { isBusinessHours: boolean; freezeActive: boolean; freezeName?: string; freezeEndsAt?: string };
  timezone: string;
}) {
  const { data } = useOperationsHealth();
  const schedulerConnected = data?.schedulerConnected ?? true;
  const [justRecovered, setJustRecovered] = useState(false);
  const [wasDisconnected, setWasDisconnected] = useState(false);

  useEffect(() => {
    if (!schedulerConnected) {
      setWasDisconnected(true);
      setJustRecovered(false);
    } else if (wasDisconnected) {
      setJustRecovered(true);
      setWasDisconnected(false);
      const timer = setTimeout(() => setJustRecovered(false), 30_000);
      return () => clearTimeout(timer);
    }
  }, [schedulerConnected, wasDisconnected]);

  return (
    <div className="flex flex-col gap-3 mb-6">
      <AnimatePresence>
        {!schedulerConnected && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="flex items-center gap-3 rounded-xl border border-status-danger/20 bg-status-danger/[0.03] px-5 py-3"
            role="status"
            aria-live="polite"
          >
            <StatusPulse status="critical" />
            <div>
              <p className="text-sm font-medium text-content-primary">Scheduler Disconnected</p>
              <p className="text-xs text-content-tertiary">
                Scheduled and polled rules are not firing. This usually resolves within 2-5 minutes.
                Webhooks received during this time are queued and will process once restored.
              </p>
              <p className="text-2xs text-content-tertiary mt-1">
                If this persists more than 10 minutes,{' '}
                <a href="mailto:support@tinyops.cc?subject=Scheduler%20Disconnect%20Persistent" className="underline">
                  contact support
                </a>.
              </p>
            </div>
          </motion.div>
        )}
        {justRecovered && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="flex items-center gap-3 rounded-xl border border-status-success/20 bg-status-success/[0.03] px-5 py-3"
            role="status"
            aria-live="polite"
          >
            <StatusPulse status="active" />
            <div>
              <p className="text-sm font-medium text-content-primary">Scheduler Recovered</p>
              <p className="text-xs text-content-tertiary">All scheduled rules are running normally again.</p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="flex items-center gap-3 rounded-xl border border-edge bg-surface-secondary/30 px-5 py-3">
        <StatusPulse
          status={currentState.freezeActive ? 'warning' : currentState.isBusinessHours ? 'active' : 'inactive'}
        />
        <div>
          <p className="text-sm font-medium text-content-primary">
            {currentState.freezeActive
              ? `Freeze active: ${currentState.freezeName}`
              : currentState.isBusinessHours
                ? 'Within business hours'
                : 'Outside business hours'}
          </p>
          <p className="text-xs text-content-tertiary">
            {currentState.freezeActive && currentState.freezeEndsAt
              ? `Ends ${formatTimeRemaining(currentState.freezeEndsAt)}`
              : currentState.isBusinessHours
                ? 'Rules with time constraints are active'
                : 'Time-constrained rules are paused'}
          </p>
          <p className="text-2xs text-content-quaternary mt-0.5">
            Schedule timezone: {timezone}
          </p>
        </div>
      </div>
    </div>
  );
}

function SchedulesPageContent() {
  const searchParams = useSearchParams();
  const [hasConfig, setHasConfig] = useState<boolean | null>(null);
  const [showEditor, setShowEditor] = useState(false);
  const [autoOpenForm, setAutoOpenForm] = useState(false);

  useEffect(() => {
    if (searchParams.get('newWindow') === 'true') {
      setAutoOpenForm(true);
      setShowEditor(true);
    }
  }, [searchParams]);

  const [currentState, setCurrentState] = useState<{
    isBusinessHours: boolean;
    freezeActive: boolean;
    freezeName?: string;
    freezeEndsAt?: string;
  } | null>(null);
  const [stateError, setStateError] = useState(false);
  const [lastStateRefreshAt, setLastStateRefreshAt] = useState<Date | null>(null);
  const [, forceStaleCheck] = useState(0);

  const [businessHoursData, setBusinessHoursData] = useState<Record<string, { enabled: boolean; start: string; end: string }> | null>(null);
  const [freezeWindows, setFreezeWindows] = useState<FreezeWindow[]>([]);
  const [timezone, setTimezone] = useState('UTC');
  const [timezoneError, setTimezoneError] = useState(false);

  useEffect(() => {
    Promise.all([
      apiClient.getBusinessHours(),
      apiClient.getFreezeWindows(),
      apiClient.getTimezone().catch(() => { setTimezoneError(true); return { timezone: 'UTC' }; }),
      apiClient.getBusinessHoursStatus().catch(() => null),
      apiClient.getFreezeStatus().catch(() => null),
    ]).then(([bh, fw, tz, bhStatus, fsStatus]) => {
      setBusinessHoursData(bh.schedule);
      setFreezeWindows(fw);
      setTimezone(tz.timezone);
      setHasConfig(!!bh.schedule || fw.length > 0);

      if (bhStatus && fsStatus) {
        setCurrentState({
          isBusinessHours: bhStatus.isBusinessHours,
          freezeActive: fsStatus.frozen,
          freezeName: fsStatus.activeWindow?.name,
          freezeEndsAt: fsStatus.activeWindow?.endsAt,
        });
        setLastStateRefreshAt(new Date());
      } else {
        setStateError(true);
      }
    }).catch(() => {
      setHasConfig(true);
      setStateError(true);
    });
  }, []);

  useEffect(() => {
    if (!lastStateRefreshAt || stateError) return;
    const timer = setTimeout(() => forceStaleCheck((t) => t + 1), 5 * 60 * 1000);
    return () => clearTimeout(timer);
  }, [lastStateRefreshAt, stateError]);

  if (hasConfig === null) {
    return (
      <PageTransition>
        <div>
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
        <div>
          <div className="flex flex-col items-center justify-center min-h-[60vh] text-center">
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
      <div>
        <FeatureCallout
          slug="freeze-windows"
          title="Freeze windows block deployments during critical periods."
          actionLabel="Set up a freeze"
          actionHref="/schedules"
          publishedDate="2026-04-15"
        />
        <PageHeader
          title="Schedules"
          subtitle="Control when your rules run with business hours and freeze windows."
        />

        {stateError ? (
          <InlineError
            message="Could not check current schedule status"
            onRetry={() => {
              setStateError(false);
              Promise.all([
                apiClient.getBusinessHoursStatus(),
                apiClient.getFreezeStatus(),
              ]).then(([bh, fs]) => {
                setCurrentState({
                  isBusinessHours: bh.isBusinessHours,
                  freezeActive: fs.frozen,
                  freezeName: fs.activeWindow?.name,
                  freezeEndsAt: fs.activeWindow?.endsAt,
                });
                setLastStateRefreshAt(new Date());
                toast.success('Schedule data refreshed');
              }).catch(() => setStateError(true));
            }}
            className="mb-6"
          />
        ) : currentState && (
          <>
            <SchedulerStatusCards
              currentState={currentState}
              timezone={timezone}
            />
            <StaleDataBanner
              visible={!!lastStateRefreshAt && Date.now() - lastStateRefreshAt.getTime() > 5 * 60 * 1000}
              context="Schedule status"
              lastSuccessAt={lastStateRefreshAt}
              onRetry={async () => {
                try {
                  const [bh, fs] = await Promise.all([
                    apiClient.getBusinessHoursStatus(),
                    apiClient.getFreezeStatus(),
                  ]);
                  setCurrentState({
                    isBusinessHours: bh.isBusinessHours,
                    freezeActive: fs.frozen,
                    freezeName: fs.activeWindow?.name,
                    freezeEndsAt: fs.activeWindow?.endsAt,
                  });
                  setLastStateRefreshAt(new Date());
                  toast.success('Schedule data refreshed');
                } catch (e) {
                  showErrorToast(e);
                }
              }}
            />
          </>
        )}

        <section className="mb-8">
          <h3 className="text-sm font-medium text-content-primary mb-3">Weekly Overview</h3>
          <ScheduleTimeline
            businessHours={businessHoursData}
            freezeWindows={freezeWindows}
            timezone={timezone}
            loading={hasConfig === null}
            timezoneError={timezoneError}
          />
        </section>

        <section className="mb-12">
          <div className="flex items-center gap-1.5 mb-1">
            <h3 className="text-sm font-medium text-content-primary">Business Hours</h3>
            <InfoTooltip text="Rules with the 'business hours' constraint will only run during these times." />
          </div>
          <p className="text-xs text-content-tertiary mb-4">
            Define when your team is working.
          </p>
          <BusinessHoursEditor />
        </section>

        <section>
          <div className="flex items-center gap-1.5 mb-1">
            <h3 className="text-sm font-medium text-content-primary">Freeze Windows</h3>
            <InfoTooltip text="All rules with freeze window constraints will pause during active freeze windows." />
          </div>
          <p className="text-xs text-content-tertiary mb-4">
            Temporarily pause rules during sensitive periods like deployments, holidays, or maintenance.
          </p>
          <FreezeWindowList initialShowForm={autoOpenForm} />
        </section>
      </div>
    </PageTransition>
  );
}
