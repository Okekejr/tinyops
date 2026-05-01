import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@tinyops/db', () => {
  const results: unknown[][] = [];
  let idx = 0;
  const chain = (): unknown =>
    new Proxy(() => {}, {
      apply: () => chain(),
      get: (_t, prop) => {
        if (prop === 'then') {
          const r = results[idx] ?? [];
          idx++;
          return (resolve: (v: unknown) => void) => resolve(r);
        }
        return chain();
      },
    });
  return {
    getDb: () => chain(),
    users: { id: 'id', email: 'email' },
    _setResults: (r: unknown[][]) => {
      results.length = 0;
      results.push(...r);
      idx = 0;
    },
  };
});

vi.mock('../../common/validate', () => ({
  validate: vi.fn((schema: { parse: (d: unknown) => unknown }, data: unknown) => schema.parse(data)),
}));

vi.mock('../../common/app-exception', () => ({
  AppException: class extends Error {
    code: string;
    status: number;
    recoverable: boolean;
    constructor(opts: { code: string; message: string; status: number; recoverable?: boolean }) {
      super(opts.message);
      this.code = opts.code;
      this.status = opts.status;
      this.recoverable = opts.recoverable ?? true;
    }
  },
}));

import { TeamController } from './team.controller';
import type { AuthenticatedRequest } from '../auth/guards/jwt.guard';
const { _setResults } = await import('@tinyops/db') as unknown as { _setResults: (r: unknown[][]) => void };

function makeReq(overrides: Partial<AuthenticatedRequest['user']> = {}): AuthenticatedRequest {
  return {
    user: { userId: 'user-1', orgId: 'org-1', orgRole: 'member', ...overrides },
  } as AuthenticatedRequest;
}

describe('TeamController', () => {
  let controller: TeamController;
  const mockTeamService = {
    acceptInvitation: vi.fn().mockResolvedValue({ success: true }),
    transferOwnership: vi.fn().mockResolvedValue({ success: true }),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    controller = new TeamController(mockTeamService as never, {} as never);
  });

  describe('acceptInvitation', () => {
    const validToken = 'a'.repeat(64);

    it('throws VALIDATION_FAILED with user-friendly message for invalid token', async () => {
      await expect(
        controller.acceptInvitation(makeReq(), { token: '' } as never),
      ).rejects.toThrow('invitation link');
    });

    it('throws NOT_FOUND when user row is null', async () => {
      _setResults([[]]);
      await expect(
        controller.acceptInvitation(makeReq(), { token: validToken } as never),
      ).rejects.toThrow('Unable to verify your account');
    });

    it('throws VALIDATION_FAILED when user has no email', async () => {
      _setResults([[{ email: null }]]);
      await expect(
        controller.acceptInvitation(makeReq(), { token: validToken } as never),
      ).rejects.toThrow('does not have an email address');
    });

    it('calls service with validated token and user email', async () => {
      _setResults([[{ email: 'alice@test.com' }]]);
      await controller.acceptInvitation(makeReq(), { token: validToken } as never);
      expect(mockTeamService.acceptInvitation).toHaveBeenCalledWith(
        validToken,
        'user-1',
        'alice@test.com',
      );
    });
  });

  describe('transferOwnership', () => {
    it('throws VALIDATION_FAILED for invalid UUID', async () => {
      await expect(
        controller.transferOwnership(makeReq(), { newOwnerId: 'bad' } as never),
      ).rejects.toThrow();
    });

    it('calls service with validated newOwnerId', async () => {
      const uuid = '550e8400-e29b-41d4-a716-446655440000';
      await controller.transferOwnership(makeReq(), { newOwnerId: uuid } as never);
      expect(mockTeamService.transferOwnership).toHaveBeenCalledWith(
        'org-1',
        uuid,
        'user-1',
      );
    });
  });
});
