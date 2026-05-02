'use client';

import { useSession } from 'next-auth/react';

import { SUPPORT_EMAIL } from '@/lib/constants';

export function FeedbackLink({ context }: { context?: string }) {
  const { data: session } = useSession();

  const subject = encodeURIComponent(
    `Issue report${context ? `: ${context}` : ''}`,
  );

  const bodyParts = [
    'Hi TinyOps team,',
    '',
    'I encountered an issue:',
    '',
    '[Describe what happened here]',
    '',
    '---',
    `Page: ${typeof window !== 'undefined' ? window.location.pathname : ''}`,
    session?.user?.id ? `User ID: ${session.user.id}` : '',
    (session?.user as { orgId?: string } | undefined)?.orgId ? `Org ID: ${(session?.user as { orgId?: string }).orgId}` : '',
    `Time: ${new Date().toISOString()}`,
    `Browser: ${typeof navigator !== 'undefined' ? navigator.userAgent : ''}`,
  ].filter(Boolean);

  const body = encodeURIComponent(bodyParts.join('\n'));
  const href = `mailto:${SUPPORT_EMAIL}?subject=${subject}&body=${body}`;

  return (
    <p className="text-center text-xs text-content-tertiary py-4">
      Something wrong?{' '}
      <a
        href={href}
        className="text-accent hover:text-accent-muted transition-colors"
      >
        Report an issue
      </a>
    </p>
  );
}
