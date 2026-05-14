export type SuggestionSource = 'github' | 'vercel' | 'supabase';
export type SuggestionTrigger = 'onboard' | 'periodic' | 'manual' | 'ai_enhanced';
export type SuggestionCategory = 'problem' | 'optimization' | 'cleanup';
export type SuggestionStatus = 'active' | 'accepted' | 'dismissed' | 'snoozed' | 'expired';

export interface SuggestionEvidence {
  metric: string;
  value: number | Record<string, unknown>;
  total: number;
  timeframe: string;
  scannedAt: string;
  sourceUrl?: string;
}

export interface SuggestedRuleConfig {
  name: string;
  triggerType: 'webhook' | 'schedule' | 'poll';
  triggerConfig: Record<string, unknown>;
  conditionConfig: Record<string, unknown>;
  actionConfig: Record<string, unknown>;
  targetRepos: string[];
  defaultMode: 'shadow';
}

export interface AISuggestion {
  id: string;
  orgId: string;
  source: SuggestionSource;
  trigger: SuggestionTrigger;
  category: SuggestionCategory;
  title: string;
  description: string | null;
  reason: string;
  confidence: number;
  confidenceReason: string | null;
  dataPoints: Record<string, unknown> | null;
  evidence: SuggestionEvidence | null;
  suggestedRule: SuggestedRuleConfig | null;
  status: SuggestionStatus;
  dismissedAt: string | null;
  dismissedBy: string | null;
  dismissReason: string | null;
  snoozedUntil: string | null;
  acceptedRuleId: string | null;
  acceptedBy: string | null;
  acceptedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SuggestionListResponse {
  data: AISuggestion[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
  activeCount: number;
}

export interface SuggestionDismissRequest {
  reason?: 'not_relevant' | 'already_handled' | 'handled_differently' | 'too_noisy' | 'will_handle_later';
}

export interface SuggestionSnoozeRequest {
  days: 7 | 14 | 30;
}

export interface SuggestionAcceptResponse {
  suggestion: AISuggestion;
  createdRuleId: string;
  ruleName: string;
}
