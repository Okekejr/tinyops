import { Injectable, Inject, Logger } from '@nestjs/common';
import type IORedis from 'ioredis';

const BUDGET_INCR_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
local ttl = redis.call('TTL', KEYS[1])
if ttl == -1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return count
`;

const BUDGET_CAPS: Record<string, number> = {
  pro: 100,
  team: 500,
  business: 2000,
};

@Injectable()
export class AIBudgetService {
  private readonly logger = new Logger(AIBudgetService.name);

  constructor(@Inject('REDIS') private readonly redis: IORedis | null) {}

  async hasRemaining(orgId: string, plan: string): Promise<boolean> {
    const cap = BUDGET_CAPS[plan];
    if (!cap) return false;

    if (!this.redis) {
      this.logger.warn('Redis unavailable — denying AI enhancement (fail-closed)');
      return false;
    }

    try {
      const key = this.getKey(orgId);
      const current = await this.redis.get(key);
      return (parseInt(current ?? '0', 10)) < cap;
    } catch (err) {
      this.logger.error({ err }, 'Budget check failed — denying AI enhancement (fail-closed)');
      return false;
    }
  }

  async increment(orgId: string): Promise<void> {
    if (!this.redis) return;

    try {
      const key = this.getKey(orgId);
      const ttlSeconds = this.daysUntilMonthEnd() * 86400;
      await this.redis.eval(BUDGET_INCR_SCRIPT, 1, key, String(ttlSeconds));
    } catch (err) {
      this.logger.error({ err }, 'Budget increment failed');
    }
  }

  async getRemaining(orgId: string, plan: string): Promise<{ remaining: number; resetAt: string }> {
    const cap = BUDGET_CAPS[plan] ?? 0;
    const now = new Date();
    const resetAt = new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString();

    if (!this.redis) return { remaining: 0, resetAt };

    try {
      const key = this.getKey(orgId);
      const current = parseInt((await this.redis.get(key)) ?? '0', 10);
      return { remaining: Math.max(0, cap - current), resetAt };
    } catch {
      return { remaining: 0, resetAt };
    }
  }

  private getKey(orgId: string): string {
    const now = new Date();
    const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    return `ai-budget:${orgId}:${month}`;
  }

  private daysUntilMonthEnd(): number {
    const now = new Date();
    const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    return Math.max(1, Math.ceil((endOfMonth.getTime() - now.getTime()) / 86400000));
  }
}
