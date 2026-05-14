import { toast } from 'sonner';
import { formatError } from './format-error';
import { ApiError, apiClient, invalidateSessionCache } from './api-client';
import { getConnectionStatus } from '@/components/providers/connection-status-provider';
import { logger } from './logger';

export function isInternalPath(url: string): boolean {
  return url.startsWith('/') && !url.startsWith('//') && !url.includes('://') && !url.includes('\\');
}

export function recoveryLabelFromPath(url: string): string {
  if (url.includes('billing')) return 'Upgrade plan';
  if (url.includes('integrations')) return 'Go to Integrations';
  if (url.includes('settings')) return 'Go to Settings';
  if (url.startsWith('/policies/')) return 'Fix policy';
  return 'View details';
}

interface ErrorToastOptions {
  onRetry?: () => void;
}

export function showErrorToast(
  error: unknown,
  options?: ErrorToastOptions,
) {
  if (getConnectionStatus() === 'disconnected') return;

  const formatted = formatError(error);
  const status = error instanceof ApiError ? error.status : 0;

  const ref = error instanceof ApiError ? error.details?.requestId : undefined;
  const toastId = ref ? `error-${status}-${ref}` : `error-${status || 'unknown'}`;

  const code = error instanceof ApiError ? error.code : undefined;

  let action: { label: string; onClick: () => void } | undefined;

  if (code === 'ORG_MEMBERSHIP_REVOKED') {
    action = {
      label: 'Sign out',
      onClick: async () => {
        const { signOut } = await import('next-auth/react');
        invalidateSessionCache();
        signOut({ callbackUrl: '/' });
      },
    };
  } else if (status === 401) {
    action = {
      label: 'Sign in',
      onClick: async () => {
        const { signIn } = await import('next-auth/react');
        signIn(undefined, { callbackUrl: window.location.href });
      },
    };
  } else if (code === 'PLAN_LIMIT_EXCEEDED') {
    apiClient.refreshOrgPlan()
      .then(() => {
        toast.success('Plan data refreshed. Please try your action again.', {
          id: 'plan-refreshed',
          duration: 5000,
        });
      })
      .catch((err) => {
        logger.error('Failed to auto-refresh org plan', { err });
        toast.warning('Automatic refresh failed. Use the "Refresh plan" button to try manually.', {
          id: 'plan-refresh-failed',
          duration: 8000,
        });
      });
    action = {
      label: 'Refresh plan',
      onClick: async () => {
        try {
          await apiClient.refreshOrgPlan();
          toast.success('Plan data refreshed. Please try again.');
        } catch {
          toast.error('Could not refresh. Please reload the page.');
        }
      },
    };
  } else if (status === 402) {
    const href = '/settings?tab=billing';
    const currentPath = window.location.pathname + window.location.search;
    if (currentPath !== href) {
      action = {
        label: 'Upgrade',
        onClick: () => { window.location.href = href; },
      };
    }
  } else if (status === 403 && error instanceof ApiError && (error.code as string) === 'ACCOUNT_PENDING_DELETION') {
    action = {
      label: 'Cancel deletion',
      onClick: () => { window.location.href = '/settings?tab=danger'; },
    };
  } else if (status === 403 && error instanceof ApiError && (error.code as string) === 'ORG_PENDING_DELETION') {
    action = {
      label: 'Cancel deletion',
      onClick: () => { window.location.href = '/settings?tab=danger'; },
    };
  } else if (status === 403) {
    action = {
      label: 'View team',
      onClick: () => { window.location.href = '/settings?tab=team'; },
    };
  } else if (formatted.recoveryUrl && isInternalPath(formatted.recoveryUrl)) {
    const currentPath = window.location.pathname + window.location.search;
    if (currentPath !== formatted.recoveryUrl) {
      const label = recoveryLabelFromPath(formatted.recoveryUrl);
      action = { label, onClick: () => { window.location.href = formatted.recoveryUrl!; } };
    }
  } else if (options?.onRetry) {
    action = {
      label: 'Retry',
      onClick: () => {
        toast.dismiss(toastId);
        options.onRetry?.();
      },
    };
  }

  const persistent = formatted.persistent || !!action;

  toast.error(formatted.message, {
    id: toastId,
    description: formatted.description,
    action,
    duration: persistent ? Infinity : 5000,
  });
}
