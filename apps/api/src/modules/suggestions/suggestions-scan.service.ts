import { Inject, Injectable, Logger } from '@nestjs/common';
import type IORedis from 'ioredis';
import { eq } from 'drizzle-orm';
import { getDb, organizations } from '@tinyops/db';
import { IntegrationsService } from '../integrations/integrations.service';
import { SuggestionsService } from './suggestions.service';
import { ScanSnapshotService } from './scan-snapshot.service';
import { SuggestionsAIService } from './ai/suggestions-ai.service';
import { GitHubAnalyzer } from './analyzers/github.analyzer';
import { VercelAnalyzer } from './analyzers/vercel.analyzer';
import { SupabaseAnalyzer } from './analyzers/supabase.analyzer';
import { CollaborativeAnalyzer } from './collaborative/collaborative.analyzer';
import { RedisStateStore } from '../../common/redis-state-store';
import { TIMEOUTS } from '../../common/queue-config';
import { SUGGESTION_LIMITS, CATEGORY_WEIGHTS, PLAN_LIMITS } from '@tinyops/shared';
import type { AISuggestion, SuggestionTrigger } from '@tinyops/shared';
import type { AnalyzerResult } from './analyzers/types';

@Injectable()
export class SuggestionsScanService {
  private readonly logger = new Logger(SuggestionsScanService.name);
  private readonly lockStore: RedisStateStore<boolean>;
  private readonly githubAnalyzer: GitHubAnalyzer;
  private readonly vercelAnalyzer: VercelAnalyzer;
  private readonly supabaseAnalyzer: SupabaseAnalyzer;

  constructor(
    @Inject('REDIS') private readonly redis: IORedis | null,
    private readonly integrationsService: IntegrationsService,
    private readonly suggestionsService: SuggestionsService,
    private readonly snapshotService: ScanSnapshotService,
    private readonly aiService: SuggestionsAIService,
    private readonly collaborativeAnalyzer: CollaborativeAnalyzer,
  ) {
    this.lockStore = new RedisStateStore<boolean>(
      redis,
      'suggestions:scan-lock',
      Math.ceil(TIMEOUTS.SUGGESTIONS_SCAN_LOCK_TTL_MS / 1000),
    );
    this.githubAnalyzer = new GitHubAnalyzer(integrationsService);
    this.vercelAnalyzer = new VercelAnalyzer(integrationsService, snapshotService);
    this.supabaseAnalyzer = new SupabaseAnalyzer(integrationsService, snapshotService);
  }

  async scanOrg(orgId: string, trigger: SuggestionTrigger): Promise<AISuggestion[]> {
    const lockKey = orgId;
    const existingLock = await this.lockStore.get(lockKey);
    if (existingLock) {
      this.logger.debug(`Scan lock active for org ${orgId}, skipping`);
      return [];
    }

    await this.lockStore.set(lockKey, true);

    try {
      const integrations = await this.integrationsService.listByOrg(orgId);
      const connectedProviders = integrations
        .filter((i) => i.status === 'connected')
        .map((i) => i.provider);

      if (connectedProviders.length === 0) {
        this.logger.debug(`No connected integrations for org ${orgId}`);
        return [];
      }

      const analyzerPromises: Promise<AnalyzerResult[]>[] = [];

      if (connectedProviders.includes('github')) {
        const repos = await this.loadGitHubRepos(orgId);
        analyzerPromises.push(this.githubAnalyzer.analyze(orgId, { orgId, repos }));
      }

      if (connectedProviders.includes('vercel')) {
        analyzerPromises.push(this.vercelAnalyzer.analyze(orgId));
      }

      if (connectedProviders.includes('supabase')) {
        analyzerPromises.push(this.supabaseAnalyzer.analyze(orgId));
      }

      analyzerPromises.push(this.collaborativeAnalyzer.analyze(orgId));

      const analyzerResults = await Promise.allSettled(analyzerPromises);
      const allResults: AnalyzerResult[] = [];

      for (const result of analyzerResults) {
        if (result.status === 'fulfilled') {
          allResults.push(...result.value);
        } else {
          this.logger.warn(`Analyzer failed: ${result.reason}`);
        }
      }

      if (allResults.length === 0) return [];

      const sorted = allResults.sort((a, b) => {
        const scoreA = CATEGORY_WEIGHTS[a.category] * a.confidence;
        const scoreB = CATEGORY_WEIGHTS[b.category] * b.confidence;
        return scoreB - scoreA;
      });

      let capped = sorted.slice(0, SUGGESTION_LIMITS.MAX_NEW_PER_SCAN);

      const plan = await this.getOrgPlan(orgId);
      const planLimits = PLAN_LIMITS[plan as keyof typeof PLAN_LIMITS];
      if (planLimits?.aiDescriptions) {
        capped = await this.aiService.enhanceBatch(capped, orgId, plan);
      }

      const upsertItems = capped.map((r) => ({
        source: r.source,
        trigger,
        category: r.category,
        title: r.title,
        description: r.description,
        reason: r.reason,
        confidence: r.confidence,
        confidenceReason: r.confidenceReason,
        dataPoints: r.dataPoints,
        evidence: r.evidence,
        suggestedRule: r.suggestedRule,
        deduplicationKey: r.deduplicationKey,
      }));

      return this.suggestionsService.upsertFromScan(orgId, upsertItems);
    } finally {
      await this.lockStore.delete(lockKey);
    }
  }

  private async getOrgPlan(orgId: string): Promise<string> {
    const db = getDb();
    const [org] = await db
      .select({ plan: organizations.plan })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    return org?.plan ?? 'free';
  }

  private async loadGitHubRepos(orgId: string): Promise<Array<{ fullName: string; name: string; defaultBranch: string }>> {
    try {
      const creds = await this.integrationsService.getCredentials(orgId, 'github');
      const provider = this.integrationsService.getProvider('github');
      if (!provider || !('listRepos' in provider)) return [];

      const { repos } = await (provider as { listRepos: (creds: unknown, opts: { perPage: number }) => Promise<{ repos: Array<{ fullName: string; name: string; defaultBranch: string }> }> }).listRepos(creds, { perPage: 10 });

      return repos.map((r) => ({
        fullName: r.fullName,
        name: r.name,
        defaultBranch: r.defaultBranch,
      }));
    } catch (err) {
      this.logger.warn(`Failed to load GitHub repos for org ${orgId}: ${(err as Error).message}`);
      return [];
    }
  }
}
