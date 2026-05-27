import { Injectable, HttpStatus } from '@nestjs/common';
import { type RuleInput, PLAN_LIMITS, parseIntervalMinutes, type PlanType, GLOB_PATTERN_MAX_LENGTH, isGlobOperator, validateGlobSyntax } from '@tinyops/shared';
import { AppException } from '../../common/app-exception';

const WEBHOOK_ONLY_CHECKS: string[] = [];

@Injectable()
export class RuleValidatorService {
  validate(rule: RuleInput, orgPlan: PlanType): void {
    this.validateTriggerConditionCompatibility(rule);
    this.validatePollInterval(rule, orgPlan);
    this.validateGitHubRepo(rule);
    this.validateGlobPattern(rule);
  }

  private validateGitHubRepo(rule: RuleInput): void {
    const isWebhook = rule.trigger.type === 'webhook';
    if (isWebhook) return;

    if (rule.condition?.provider === 'github' && !rule.condition.repo) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'GitHub conditions require a repository to be specified', status: HttpStatus.BAD_REQUEST });
    }
    if (rule.condition?.provider === 'github' && rule.condition.repo && !rule.condition.repo.includes('/')) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: `Repository must be in "owner/repo" format (e.g. "Okekejr/tinyops-mcp-server"). Got: "${rule.condition.repo}"`, status: HttpStatus.BAD_REQUEST });
    }
    if (rule.action.provider === 'github' && !rule.action.repo) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'GitHub actions require a repository to be specified', status: HttpStatus.BAD_REQUEST });
    }
    if (rule.action.provider === 'github' && rule.action.repo && !rule.action.repo.includes('/')) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: `Repository must be in "owner/repo" format (e.g. "Okekejr/tinyops-mcp-server"). Got: "${rule.action.repo}"`, status: HttpStatus.BAD_REQUEST });
    }
  }

  private validateTriggerConditionCompatibility(rule: RuleInput): void {
    if (!rule.condition) return;

    const isWebhookOnly = WEBHOOK_ONLY_CHECKS.some((check) =>
      rule.condition!.check.startsWith(check.replace('.*', '')),
    );

    if (isWebhookOnly && rule.trigger.type !== 'webhook') {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: `The check "${rule.condition.check}" requires a webhook trigger because it depends on event payload data. ` +
          `Schedule and poll triggers cannot provide this context.`,
        status: HttpStatus.BAD_REQUEST,
      });
    }
  }

  private validatePollInterval(rule: RuleInput, orgPlan: PlanType): void {
    if (rule.trigger.type !== 'poll') return;

    const interval = rule.trigger.interval;
    const intervalMin = parseIntervalMinutes(interval);
    const minAllowed = PLAN_LIMITS[orgPlan].minPollIntervalMin;

    if (intervalMin < minAllowed) {
      throw new AppException({
        code: 'PLAN_LIMIT_EXCEEDED',
        message: `Minimum poll interval for ${orgPlan} plan is ${minAllowed} minutes. Upgrade for faster polling.`,
        status: HttpStatus.FORBIDDEN,
        details: { resource: 'poll_interval' },
      });
    }
  }

  private validateGlobPattern(rule: RuleInput): void {
    if (!rule.condition) return;
    const { operator, value } = rule.condition;
    if (!isGlobOperator(operator)) return;

    if (typeof value !== 'string' || value.length === 0) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'A pattern value is required for matching operators. Enter a glob pattern like *.test.* or src/**/*.ts.',
        status: HttpStatus.BAD_REQUEST,
      });
    }

    if (value.length > GLOB_PATTERN_MAX_LENGTH) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: `Pattern must be ${GLOB_PATTERN_MAX_LENGTH} characters or fewer. Use multiple rules with shorter patterns for complex matching.`,
        status: HttpStatus.BAD_REQUEST,
      });
    }

    const syntax = validateGlobSyntax(value);
    if (!syntax.valid) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: `Invalid glob pattern: ${syntax.error}. Use * for any characters, ? for a single character, ** to match across directories.`,
        status: HttpStatus.BAD_REQUEST,
      });
    }
  }
}
