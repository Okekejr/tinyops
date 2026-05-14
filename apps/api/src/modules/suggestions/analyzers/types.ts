import type { SuggestionSource, SuggestionCategory, SuggestionEvidence, SuggestedRuleConfig } from '@tinyops/shared';

export interface AnalyzerResult {
  source: SuggestionSource;
  category: SuggestionCategory;
  title: string;
  description: string | null;
  reason: string;
  confidence: number;
  confidenceReason: string;
  dataPoints: Record<string, unknown> | null;
  evidence: SuggestionEvidence | null;
  suggestedRule: SuggestedRuleConfig | null;
  deduplicationKey: string;
}

export interface AnalyzerContext {
  orgId: string;
  repos: Array<{ fullName: string; name: string; defaultBranch: string }>;
}
