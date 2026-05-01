'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageTransition } from '@/components/ui/motion';
import { RuleConfigCard } from '@/components/pr-health/rule-config-card';
import { apiClient } from '@/lib/api-client';
import { DEPLOY_SAFETY_PACK_ID, DEPLOY_SAFETY_RULES } from '@tinyops/shared';
import { NotificationPreferences } from '@/components/dashboard/notification-preferences';
import { Skeleton } from '@/components/ui/skeleton';

interface RuleState {
  key: string;
  ruleId: string | null;
  name: string;
  description: string;
  status: 'live' | 'coming_soon';
  enabled: boolean;
}

export default function DeploySafetySettingsPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [ruleStates, setRuleStates] = useState<RuleState[]>([]);
  const [deactivating, setDeactivating] = useState(false);

  useEffect(() => {
    loadSettings();
  }, []);

  const loadSettings = async () => {
    try {
      const packRules = (await apiClient.getPackRules(DEPLOY_SAFETY_PACK_ID)) as Array<{
        id: string;
        name: string;
      }>;

      const states: RuleState[] = Object.entries(DEPLOY_SAFETY_RULES).map(([key, rule]) => {
        const dbRule = packRules.find((r) => r.name === rule.name);
        return {
          key,
          ruleId: dbRule?.id ?? null,
          name: rule.name,
          description: rule.description,
          status: rule.status as 'live' | 'coming_soon',
          enabled: !!dbRule,
        };
      });
      setRuleStates(states);
    } catch {
      // Failed to load
    } finally {
      setLoading(false);
    }
  };

  const handleDeactivate = async () => {
    setDeactivating(true);
    try {
      await apiClient.deactivatePack(DEPLOY_SAFETY_PACK_ID);
      router.push('/dashboard/deploy-safety');
    } catch {
      setDeactivating(false);
    }
  };

  if (loading) {
    return (
      <PageTransition className="space-y-6">
        <Skeleton className="h-8 w-48" />
        <div className="space-y-3">
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </div>
      </PageTransition>
    );
  }

  return (
    <PageTransition className="space-y-6">
      <div className="flex items-center gap-3">
        <button
          onClick={() => router.push('/dashboard/deploy-safety')}
          className="flex items-center gap-1.5 text-sm text-content-tertiary hover:text-content-secondary transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Deploy Safety
        </button>
      </div>

      <div>
        <h1 className="text-xl font-semibold text-content-primary">Deploy Safety Rules</h1>
        <p className="text-sm text-content-tertiary">Manage your deploy monitoring rules</p>
      </div>

      <div className="space-y-3">
        {ruleStates.map((rule) => (
          <RuleConfigCard
            key={rule.key}
            title={rule.name}
            description={rule.description}
            enabled={rule.enabled}
            status={rule.status}
            onToggle={() => {}}
          >
            <p className="text-xs text-content-tertiary">
              {rule.status === 'coming_soon'
                ? 'This rule is coming soon.'
                : 'This rule monitors pushes to main and sends Slack notifications.'}
            </p>
          </RuleConfigCard>
        ))}
      </div>

      {/* Notifications */}
      <div className="border-t border-edge pt-6">
        <NotificationPreferences
          packId="deploy-safety"
          currentPreferences={{
            slackEnabled: false,
            slackChannel: '',
            emailEnabled: false,
            emailRecipients: [],
            dashboardOnly: true,
            threshold: 'warnings',
          }}
          onSave={async (prefs) => {
            await apiClient.updatePackNotificationPreferences('deploy-safety', prefs as unknown as Record<string, unknown>);
          }}
        />
      </div>

      <div className="border-t border-edge pt-6">
        <Button
          variant="danger"
          size="sm"
          onClick={handleDeactivate}
          disabled={deactivating}
        >
          {deactivating ? 'Disabling...' : 'Disable Deploy Safety Pack'}
        </Button>
        <p className="text-2xs text-content-tertiary mt-2">
          This will remove all Deploy Safety rules and stop monitoring.
        </p>
      </div>
    </PageTransition>
  );
}
