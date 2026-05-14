import { Injectable, Logger } from '@nestjs/common';
import { Inject } from '@nestjs/common';
import {
  BedrockRuntimeClient,
  InvokeModelCommand,
} from '@aws-sdk/client-bedrock-runtime';
import type IORedis from 'ioredis';
import { appConfig } from '../../../common/app-config';
import { AIBudgetService } from './ai-budget.service';
import { buildEnhancePrompt } from './prompts';
import type { AnalyzerResult } from '../analyzers/types';

interface AIEnhancement {
  description: string;
  confidenceReason: string;
}

const CACHE_TTL_SECONDS = 7 * 24 * 60 * 60;
const CACHE_PREFIX = 'ai-suggestion-cache:';

@Injectable()
export class SuggestionsAIService {
  private readonly logger = new Logger(SuggestionsAIService.name);
  private readonly bedrock: BedrockRuntimeClient | null;

  constructor(
    @Inject('REDIS') private readonly redis: IORedis | null,
    private readonly budgetService: AIBudgetService,
  ) {
    this.bedrock = appConfig.aiEnabled
      ? new BedrockRuntimeClient({ region: appConfig.awsBedrockRegion })
      : null;
  }

  async enhanceBatch(
    suggestions: AnalyzerResult[],
    orgId: string,
    plan: string,
  ): Promise<AnalyzerResult[]> {
    if (!this.bedrock) return suggestions;

    const budgetOk = await this.budgetService.hasRemaining(orgId, plan);
    if (!budgetOk) return suggestions;

    return Promise.all(
      suggestions.map((s) =>
        this.enhanceSuggestion(s, orgId).catch((err) => {
          this.logger.error(
            { err, deduplicationKey: s.deduplicationKey },
            'AI enhancement failed, using heuristic',
          );
          return s;
        }),
      ),
    );
  }

  private async enhanceSuggestion(
    suggestion: AnalyzerResult,
    orgId: string,
  ): Promise<AnalyzerResult> {
    if (!this.bedrock) return suggestion;

    const cached = await this.getCached(suggestion.deduplicationKey);
    if (cached) {
      return {
        ...suggestion,
        description: cached.description,
        confidenceReason: cached.confidenceReason,
      };
    }

    const prompt = buildEnhancePrompt(
      suggestion.title,
      suggestion.reason,
      suggestion.evidence,
      suggestion.category,
    );

    try {
      const body = JSON.stringify({
        anthropic_version: 'bedrock-2023-05-31',
        max_tokens: 200,
        messages: [{ role: 'user', content: prompt }],
      });

      const command = new InvokeModelCommand({
        modelId: appConfig.aiModel,
        contentType: 'application/json',
        accept: 'application/json',
        body: new TextEncoder().encode(body),
      });

      const response = await this.bedrock.send(command);
      const responseBody = JSON.parse(new TextDecoder().decode(response.body));

      const text = responseBody.content?.[0]?.type === 'text'
        ? responseBody.content[0].text
        : null;
      if (!text) return suggestion;

      const parsed = this.parseResponse(text);
      if (!parsed) return suggestion;

      await this.budgetService.increment(orgId);
      await this.setCache(suggestion.deduplicationKey, parsed);

      return {
        ...suggestion,
        description: parsed.description,
        confidenceReason: parsed.confidenceReason,
      };
    } catch (err) {
      this.logger.error({ err }, 'Bedrock API call failed');
      return suggestion;
    }
  }

  private parseResponse(text: string): AIEnhancement | null {
    try {
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return null;
      const parsed = JSON.parse(jsonMatch[0]);
      if (
        typeof parsed.description === 'string' &&
        typeof parsed.confidenceReason === 'string'
      ) {
        return {
          description: parsed.description.slice(0, 200),
          confidenceReason: parsed.confidenceReason.slice(0, 150),
        };
      }
      return null;
    } catch {
      return null;
    }
  }

  private async getCached(deduplicationKey: string): Promise<AIEnhancement | null> {
    if (!this.redis) return null;
    try {
      const raw = await this.redis.get(`${CACHE_PREFIX}${deduplicationKey}`);
      if (!raw) return null;
      return JSON.parse(raw) as AIEnhancement;
    } catch {
      return null;
    }
  }

  private async setCache(deduplicationKey: string, value: AIEnhancement): Promise<void> {
    if (!this.redis) return;
    try {
      await this.redis.set(
        `${CACHE_PREFIX}${deduplicationKey}`,
        JSON.stringify(value),
        'EX',
        CACHE_TTL_SECONDS,
      );
    } catch {
      // Non-critical — cache miss on next call is acceptable
    }
  }
}
