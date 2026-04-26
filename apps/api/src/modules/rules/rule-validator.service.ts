import { Injectable, BadRequestException } from '@nestjs/common';
import { type RuleInput, PLAN_LIMITS, parseIntervalMinutes, type PlanType } from '@tinyops/shared';

const WEBHOOK_ONLY_CHECKS = ['pr.files', 'pr.labels', 'pr.review_status'];

@Injectable()
export class RuleValidatorService {
  validate(rule: RuleInput, orgPlan: PlanType): void {
    this.validateTriggerConditionCompatibility(rule);
    this.validatePollInterval(rule, orgPlan);
    this.validateGitHubRepo(rule);
  }

  private validateGitHubRepo(rule: RuleInput): void {
    const isWebhook = rule.trigger.type === 'webhook';
    if (isWebhook) return;

    if (rule.condition?.provider === 'github' && !rule.condition.repo) {
      throw new BadRequestException('GitHub conditions require a repository to be specified');
    }
    if (rule.action.provider === 'github' && !rule.action.repo) {
      throw new BadRequestException('GitHub actions require a repository to be specified');
    }
  }

  private validateTriggerConditionCompatibility(rule: RuleInput): void {
    if (!rule.condition) return;

    const isWebhookOnly = WEBHOOK_ONLY_CHECKS.some((check) =>
      rule.condition!.check.startsWith(check.replace('.*', '')),
    );

    if (isWebhookOnly && rule.trigger.type !== 'webhook') {
      throw new BadRequestException(
        `The check "${rule.condition.check}" requires a webhook trigger because it depends on event payload data. ` +
          `Schedule and poll triggers cannot provide this context.`,
      );
    }
  }

  private validatePollInterval(rule: RuleInput, orgPlan: PlanType): void {
    if (rule.trigger.type !== 'poll') return;

    const interval = rule.trigger.interval;
    const intervalMin = parseIntervalMinutes(interval);
    const minAllowed = PLAN_LIMITS[orgPlan].minPollIntervalMin;

    if (intervalMin < minAllowed) {
      throw new BadRequestException(
        `Minimum poll interval for ${orgPlan} plan is ${minAllowed} minutes. Upgrade for faster polling.`,
      );
    }
  }
}
