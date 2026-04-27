import { Injectable } from '@nestjs/common';
import type { Finding } from './pr-health.service';

export interface SlackBlockKitMessage {
  text: string;
  blocks: unknown[];
}

@Injectable()
export class PrHealthSlackService {
  buildAlertMessage(repo: string, finding: Finding, dashboardUrl: string): SlackBlockKitMessage {
    const ruleLabels: Record<string, string> = {
      stale_pr: 'Stale PR Detection',
      oversized_pr: 'Oversized PR Warning',
      missing_tests: 'Missing Tests Alert',
    };

    const text = `⚠️ PR Health Alert: PR #${finding.prNumber} in ${repo} — ${finding.detail}`;

    const blocks = [
      {
        type: 'header',
        text: { type: 'plain_text', text: '⚠️ PR Health Alert', emoji: true },
      },
      {
        type: 'section',
        fields: [
          { type: 'mrkdwn', text: `*Repository:*\n${repo}` },
          { type: 'mrkdwn', text: `*Rule:*\n${ruleLabels[finding.rule] ?? finding.rule}` },
        ],
      },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*<${finding.url}|PR #${finding.prNumber} — ${finding.prTitle}>*\n${finding.detail}. Author: @${finding.author}`,
        },
      },
      {
        type: 'actions',
        elements: [
          {
            type: 'button',
            text: { type: 'plain_text', text: 'View PR', emoji: true },
            url: finding.url,
            action_id: `view_pr_${finding.prNumber}`,
          },
          {
            type: 'button',
            text: { type: 'plain_text', text: 'Snooze 3d', emoji: true },
            action_id: `snooze_pr_${finding.prNumber}_${finding.rule}`,
          },
        ],
      },
      {
        type: 'context',
        elements: [
          {
            type: 'mrkdwn',
            text: `Sent by TinyOps · <${dashboardUrl}|View Dashboard>`,
          },
        ],
      },
    ];

    return { text, blocks };
  }

  buildDigestMessage(repo: string, findings: Finding[], score: number, dashboardUrl: string): SlackBlockKitMessage {
    const issueCount = findings.filter((f) => f.severity === 'warning').length;
    const text = `PR Health Report — ${issueCount} issue${issueCount !== 1 ? 's' : ''} in ${repo}`;

    const findingLines = findings
      .filter((f) => f.severity === 'warning')
      .slice(0, 5)
      .map((f) => `• <${f.url}|PR #${f.prNumber}> — ${f.detail}`)
      .join('\n');

    const blocks = [
      {
        type: 'header',
        text: { type: 'plain_text', text: `📊 PR Health Report — ${repo}`, emoji: true },
      },
      {
        type: 'section',
        fields: [
          { type: 'mrkdwn', text: `*Health Score:*\n${score}/100` },
          { type: 'mrkdwn', text: `*Issues:*\n${issueCount}` },
        ],
      },
      ...(findingLines
        ? [{
            type: 'section' as const,
            text: { type: 'mrkdwn' as const, text: `*Active Issues:*\n${findingLines}` },
          }]
        : []),
      {
        type: 'actions',
        elements: [
          {
            type: 'button',
            text: { type: 'plain_text', text: 'Open Dashboard', emoji: true },
            url: dashboardUrl,
            style: 'primary',
            action_id: 'open_dashboard',
          },
        ],
      },
      {
        type: 'context',
        elements: [
          { type: 'mrkdwn', text: 'Sent by TinyOps PR Health' },
        ],
      },
    ];

    return { text, blocks };
  }
}
