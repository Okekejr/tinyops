import { Injectable, Logger } from '@nestjs/common';
import { eq, and, sql } from 'drizzle-orm';
import { getDb, rules, suggestions } from '@tinyops/db';
import { SimilarityService } from './similarity.service';
import type { AnalyzerResult } from '../analyzers/types';

@Injectable()
export class CollaborativeAnalyzer {
  private readonly logger = new Logger(CollaborativeAnalyzer.name);

  constructor(private readonly similarity: SimilarityService) {}

  async analyze(orgId: string): Promise<AnalyzerResult[]> {
    const profile = await this.similarity.getOrgProfile(orgId);
    const popular = await this.similarity.getPopularRulesForProfile(profile);

    if (popular.length === 0) return [];

    const existingRules = await this.getExistingRuleTemplates(orgId);
    const results: AnalyzerResult[] = [];

    for (const rule of popular) {
      if (existingRules.has(rule.ruleTemplate)) continue;

      results.push({
        source: 'github',
        category: 'optimization',
        title: `Teams like yours use: ${rule.suggestedName}`,
        description: null,
        reason: rule.reason,
        confidence: Math.min(95, rule.adoptionRate),
        confidenceReason: `${rule.adoptionRate}% of teams with your setup use this rule`,
        dataPoints: { adoptionRate: rule.adoptionRate, profileKey: profile.profileKey },
        evidence: {
          metric: 'team_adoption_rate',
          value: rule.adoptionRate,
          total: 100,
          timeframe: 'all_time',
          scannedAt: new Date().toISOString(),
        },
        suggestedRule: {
          name: rule.suggestedName,
          triggerType: rule.triggerType,
          triggerConfig: rule.triggerConfig,
          conditionConfig: rule.conditionConfig,
          actionConfig: rule.actionConfig,
          targetRepos: [],
          defaultMode: 'shadow',
        },
        deduplicationKey: `collaborative:${rule.ruleTemplate}`,
      });
    }

    return results;
  }

  private async getExistingRuleTemplates(orgId: string): Promise<Set<string>> {
    const db = getDb();

    const [orgRuleTemplates, acceptedSuggestions] = await Promise.all([
      db
        .select({ sourceTemplateId: rules.sourceTemplateId })
        .from(rules)
        .where(and(eq(rules.orgId, orgId), sql`${rules.sourceTemplateId} IS NOT NULL`))
        .limit(200),
      db
        .select({ deduplicationKey: suggestions.deduplicationKey })
        .from(suggestions)
        .where(
          and(
            eq(suggestions.orgId, orgId),
            eq(suggestions.status, 'accepted'),
            sql`${suggestions.deduplicationKey} LIKE 'collaborative:%'`,
          ),
        )
        .limit(200),
    ]);

    const templates = new Set<string>();
    for (const r of orgRuleTemplates) {
      if (r.sourceTemplateId) templates.add(r.sourceTemplateId);
    }
    for (const s of acceptedSuggestions) {
      templates.add(s.deduplicationKey.slice('collaborative:'.length));
    }
    return templates;
  }
}
