import type { PlanType } from '@tinyops/shared';
import { PLAN_LIMITS } from '@tinyops/shared';

export interface PlanCardData {
  id: PlanType;
  name: string;
  description: string;
  monthly: number;
  annual: number;
  highlights: string[];
  cta: string;
  highlighted: boolean;
}

export const PLANS: PlanCardData[] = [
  {
    id: 'free',
    name: 'Free',
    description: 'The full enforcement layer for solo developers.',
    monthly: 0,
    annual: 0,
    highlights: [`${PLAN_LIMITS.free.maxRules} active rules`, `${PLAN_LIMITS.free.maxExecutionsPerDay} executions/day`, `${PLAN_LIMITS.free.integrations} integrations`, 'Community support'],
    cta: 'Get Started',
    highlighted: false,
  },
  {
    id: 'pro',
    name: 'Pro',
    description: 'For developers enforcing standards across repos.',
    monthly: 19,
    annual: 190,
    highlights: [`${PLAN_LIMITS.pro.maxRules} rules`, `${PLAN_LIMITS.pro.maxExecutionsPerDay.toLocaleString()} executions/day`, `${PLAN_LIMITS.pro.integrations} integrations`, `${PLAN_LIMITS.pro.minPollIntervalMin}-min polling`],
    cta: 'Get Started',
    highlighted: true,
  },
  {
    id: 'team',
    name: 'Team',
    description: 'For teams with shared policies and approval workflows.',
    monthly: 49,
    annual: 490,
    highlights: ['Unlimited rules', `${PLAN_LIMITS.team.maxExecutionsPerDay.toLocaleString()} executions/day`, 'Unlimited integrations', `${PLAN_LIMITS.team.minPollIntervalMin}-min polling`],
    cta: 'Get Started',
    highlighted: false,
  },
  {
    id: 'business',
    name: 'Business',
    description: 'For organizations requiring SLA guarantees and dedicated support.',
    monthly: 99,
    annual: 990,
    highlights: ['Everything in Team', 'Unlimited executions', 'SLA guarantee', 'Dedicated support'],
    cta: 'Contact Sales',
    highlighted: false,
  },
];

export const FEATURES = [
  { category: 'Rules', items: [
    { name: 'Maximum rules', values: [`${PLAN_LIMITS.free.maxRules}`, `${PLAN_LIMITS.pro.maxRules}`, 'Unlimited', 'Unlimited'] },
    { name: 'Visual rule builder', values: [true, true, true, true] },
    { name: 'YAML editor', values: [true, true, true, true] },
    { name: 'Rule templates', values: [true, true, true, true] },
  ]},
  { category: 'Executions', items: [
    { name: 'Executions per day', values: [`${PLAN_LIMITS.free.maxExecutionsPerDay}`, `${PLAN_LIMITS.pro.maxExecutionsPerDay.toLocaleString()}`, `${PLAN_LIMITS.team.maxExecutionsPerDay.toLocaleString()}`, 'Unlimited'] },
    { name: 'Execution log retention', values: ['30 days', '90 days', '90 days', '90 days'] },
    { name: 'Minimum poll interval', values: [`${PLAN_LIMITS.free.minPollIntervalMin} min`, `${PLAN_LIMITS.pro.minPollIntervalMin} min`, `${PLAN_LIMITS.team.minPollIntervalMin} min`, `${PLAN_LIMITS.business.minPollIntervalMin} min`] },
  ]},
  { category: 'Integrations', items: [
    { name: 'Connected integrations', values: [`${PLAN_LIMITS.free.integrations}`, `${PLAN_LIMITS.pro.integrations}`, 'Unlimited', 'Unlimited'] },
    { name: 'GitHub', values: [true, true, true, true] },
    { name: 'Vercel', values: [true, true, true, true] },
    { name: 'Supabase', values: [true, true, true, true] },
    { name: 'Slack', values: [true, true, true, true] },
    { name: 'Email', values: [true, true, true, true] },
  ]},
  { category: 'Team', items: [
    { name: 'Team members', values: [`${PLAN_LIMITS.free.maxTeamMembers}`, `${PLAN_LIMITS.pro.maxTeamMembers}`, 'Unlimited', 'Unlimited'] },
    { name: 'SSO / SAML', values: [false, false, false, 'Coming soon'] },
  ]},
  { category: 'Policies', items: [
    { name: 'Protected repos', values: [`${PLAN_LIMITS.free.maxProtectedRepos}`, `${PLAN_LIMITS.pro.maxProtectedRepos}`, 'Unlimited', 'Unlimited'] },
    { name: 'Max policies', values: [`${PLAN_LIMITS.free.maxPolicies}`, `${PLAN_LIMITS.pro.maxPolicies}`, 'Unlimited', 'Unlimited'] },
  ]},
  { category: 'Support', items: [
    { name: 'Community support', values: [true, true, true, true] },
    { name: 'Priority support', values: [false, true, true, true] },
    { name: 'Dedicated support', values: [false, false, false, true] },
    { name: 'SLA guarantee', values: [false, false, false, true] },
  ]},
] as const;

export const BILLING_FAQS = [
  { q: 'What happens when I hit my daily execution limit?', a: 'Your rules pause until the daily limit resets. No executions are lost. Upgrade for higher limits or wait for the reset.' },
  { q: 'How does annual billing work?', a: 'Pay upfront and save the equivalent of 2 months. You can cancel anytime and your plan stays active until the end of the billing period.' },
  { q: 'Can I switch plans mid-cycle?', a: 'Upgrades take effect immediately and are prorated. Downgrades apply at the end of your current billing period. No penalties either way.' },
  { q: 'What payment methods do you accept?', a: 'All major credit cards via Stripe. We don\'t store your card details directly.' },
  { q: 'What happens if my payment fails?', a: 'We retry automatically for 14 days. Your plan stays fully active during the grace period. You\'ll receive email reminders to update your payment method.' },
  { q: 'Can I cancel anytime?', a: 'Yes. No contracts, no cancellation fees. Downgrade to Free whenever you want. Your rules and data are preserved.' },
];
