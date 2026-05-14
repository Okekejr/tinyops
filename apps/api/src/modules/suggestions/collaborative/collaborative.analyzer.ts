import { Injectable, Logger } from '@nestjs/common';
import { eq, and, count } from 'drizzle-orm';
import { getDb, rules } from '@tinyops/db';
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
    const orgRules = await db
      .select({ name: rules.name })
      .from(rules)
      .where(eq(rules.orgId, orgId))
      .limit(200);

    const templates = new Set<string>();
    for (const r of orgRules) {
      const normalized = r.name.toLowerCase().replace(/[^a-z0-9]/g, '-');
      templates.add(normalized);
    }
    return templates;
  }
}
