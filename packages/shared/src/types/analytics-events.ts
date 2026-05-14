export type UpgradeEventType =
  | 'upgrade_prompt_viewed'
  | 'upgrade_prompt_dismissed'
  | 'upgrade_prompt_clicked'
  | 'trial_prompt_clicked'
  | 'checkout_started'
  | 'checkout_completed'
  | 'checkout_cancelled'
  | 'trial_started'
  | 'trial_converted'
  | 'trial_expired';

export interface UpgradeEvent {
  type: UpgradeEventType;
  resource: 'rules' | 'repos' | 'integrations' | 'team';
  location: string;
  plan: string;
  metadata?: Record<string, string>;
}
