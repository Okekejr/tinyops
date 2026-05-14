import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EmailProcessor } from './email.processor';

vi.mock('../../common/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const mockSendTemplateEmail = vi.fn();
vi.mock('@tinyops/email', () => ({
  sendTemplateEmail: (...args: unknown[]) => mockSendTemplateEmail(...args),
}));

let queryResults: unknown[] = [];
let queryIndex = 0;
let updatedSets: unknown[] = [];

vi.mock('@tinyops/db', () => {
  const createChain = () => {
    const chain: Record<string, unknown> = {};
    const methods = ['select', 'from', 'where', 'limit', 'update', 'set'];
    for (const m of methods) {
      chain[m] = vi.fn((arg?: unknown) => {
        if (m === 'set') updatedSets.push(arg);
        if (m === 'limit') {
          const result = queryResults[queryIndex] ?? [];
          queryIndex++;
          return Promise.resolve(result);
        }
        return chain;
      });
    }
    chain.then = (resolve: (v: unknown) => void) => {
      const result = queryResults[queryIndex] ?? [];
      queryIndex++;
      return Promise.resolve(result).then(resolve);
    };
    return chain;
  };

  return {
    getDb: () => ({
      select: () => createChain(),
      update: () => createChain(),
    }),
    notifications: { id: 'id', emailSentAt: 'email_sent_at', emailMessageId: 'email_message_id' },
    users: { email: 'email', emailBouncedAt: 'email_bounced_at' },
  };
});

const createJob = (overrides: Record<string, unknown> = {}) => ({
  data: {
    to: 'user@example.com',
    subject: 'Test',
    templateId: 'welcome',
    data: {},
    notificationId: 'notif-1',
    unsubscribeUrl: null,
    ...overrides,
  },
  attemptsMade: 0,
  token: 'job-token',
  moveToDelayed: vi.fn(),
});

describe('EmailProcessor', () => {
  let mockRedis: { incr: ReturnType<typeof vi.fn>; expire: ReturnType<typeof vi.fn> };
  let processor: EmailProcessor;

  beforeEach(() => {
    queryResults = [];
    queryIndex = 0;
    updatedSets = [];
    mockSendTemplateEmail.mockReset();
    mockRedis = { incr: vi.fn().mockResolvedValue(1), expire: vi.fn() };
    processor = new EmailProcessor(mockRedis as never, { beat: vi.fn() } as never);
  });

  it('sends email and updates notification on success', async () => {
    queryResults = [
      [{ emailBouncedAt: null }],
    ];
    mockSendTemplateEmail.mockResolvedValue({ id: 'msg-123', skipped: false });
    const job = createJob();

    await processor.process(job as never);

    expect(mockSendTemplateEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'user@example.com',
        subject: 'Test',
        templateId: 'welcome',
      }),
    );
    expect(updatedSets.length).toBeGreaterThan(0);
  });

  it('skips bounced email addresses', async () => {
    queryResults = [
      [{ emailBouncedAt: new Date() }],
    ];
    const job = createJob();

    await processor.process(job as never);

    expect(mockSendTemplateEmail).not.toHaveBeenCalled();
  });

  it('delays job when rate limit reached', async () => {
    queryResults = [
      [{ emailBouncedAt: null }],
    ];
    mockRedis.incr.mockResolvedValue(8);
    const job = createJob();

    await processor.process(job as never);

    expect(job.moveToDelayed).toHaveBeenCalledWith(
      expect.any(Number),
      'job-token',
    );
    expect(mockSendTemplateEmail).not.toHaveBeenCalled();
  });

  it('sets rate key expiry on first request in window', async () => {
    queryResults = [
      [{ emailBouncedAt: null }],
    ];
    mockRedis.incr.mockResolvedValue(1);
    mockSendTemplateEmail.mockResolvedValue({ id: 'msg-1', skipped: false });

    await processor.process(createJob() as never);

    expect(mockRedis.expire).toHaveBeenCalledWith(expect.any(String), 2);
  });

  it('skips when EMAIL_ENABLED=false (result.skipped)', async () => {
    queryResults = [
      [{ emailBouncedAt: null }],
    ];
    mockSendTemplateEmail.mockResolvedValue({ skipped: true });

    await processor.process(createJob() as never);

    expect(updatedSets).toHaveLength(0);
  });

  it('does not retry on 4xx errors (except 429)', async () => {
    queryResults = [
      [{ emailBouncedAt: null }],
    ];
    const err = Object.assign(new Error('Bad request'), { statusCode: 400 });
    mockSendTemplateEmail.mockRejectedValue(err);

    await processor.process(createJob() as never);
    // Should NOT throw — swallows 4xx
  });

  it('retries on 429 errors (throws)', async () => {
    queryResults = [
      [{ emailBouncedAt: null }],
    ];
    const err = Object.assign(new Error('Too many requests'), { statusCode: 429 });
    mockSendTemplateEmail.mockRejectedValue(err);

    await expect(processor.process(createJob() as never)).rejects.toThrow('Too many requests');
  });

  it('retries on 5xx errors (throws)', async () => {
    queryResults = [
      [{ emailBouncedAt: null }],
    ];
    const err = Object.assign(new Error('Server error'), { statusCode: 500 });
    mockSendTemplateEmail.mockRejectedValue(err);

    await expect(processor.process(createJob() as never)).rejects.toThrow('Server error');
  });

  it('skips rate limiting when Redis is null', async () => {
    const noRedisProcessor = new EmailProcessor(null as never, { beat: vi.fn() } as never);
    queryResults = [
      [{ emailBouncedAt: null }],
    ];
    mockSendTemplateEmail.mockResolvedValue({ id: 'msg-1', skipped: false });

    await noRedisProcessor.process(createJob() as never);

    expect(mockRedis.incr).not.toHaveBeenCalled();
    expect(mockSendTemplateEmail).toHaveBeenCalled();
  });

  it('does not update notification when notificationId is null', async () => {
    queryResults = [
      [{ emailBouncedAt: null }],
    ];
    mockSendTemplateEmail.mockResolvedValue({ id: 'msg-1', skipped: false });

    await processor.process(createJob({ notificationId: null }) as never);

    expect(updatedSets).toHaveLength(0);
  });
});
