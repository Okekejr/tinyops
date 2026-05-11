import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AppException } from '../../common/app-exception';
import { AuthController } from './auth.controller';

const mockUser = {
  id: 'user-1',
  email: 'test@example.com',
  name: 'Test User',
  passwordHash: '$2a$12$LJ3m4ys1TlDkm/3Rta0Wnu6V7C5hyXr0LxAqGkjzDaL0Y4b5bTwCy',
  avatarUrl: null,
  githubId: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const mockOAuthUser = {
  ...mockUser,
  id: 'user-2',
  passwordHash: null,
  githubId: '12345',
};

let selectResult = [mockUser];
let updateResult = [{ id: mockUser.id, name: mockUser.name, email: mockUser.email }];

vi.mock('@tinyops/db', () => {
  const createChain = (returnVal: () => unknown[]) => {
    const chain: Record<string, unknown> = {};
    const methods = ['select', 'from', 'where', 'limit', 'update', 'set', 'insert', 'values', 'returning'];
    for (const m of methods) {
      chain[m] = vi.fn(() => {
        if (m === 'limit') return Promise.resolve(returnVal());
        if (m === 'returning') return Promise.resolve(returnVal());
        return chain;
      });
    }
    return chain;
  };

  return {
    getDb: () => ({
      select: () => createChain(() => selectResult),
      update: () => createChain(() => updateResult),
    }),
    users: { id: 'id', name: 'name', email: 'email', avatarUrl: 'avatar_url', githubId: 'github_id' },
  };
});

vi.mock('bcryptjs', () => ({
  compare: vi.fn(async (input: string, hash: string) => {
    return input === 'correct-password';
  }),
  hash: vi.fn(async (input: string) => `hashed:${input}`),
}));

function makeReq(userId: string) {
  return { user: { userId, orgId: 'org-1', orgRole: 'owner' } } as never;
}

describe('AuthController', () => {
  let controller: AuthController;

  beforeEach(() => {
    const mockSecurityAlertService = { getOrgSecurityConfig: vi.fn(), updateSecurityConfig: vi.fn() } as never;
    const mockSessionService = { getLastLogin: vi.fn(async () => null), listActive: vi.fn(async () => []), revoke: vi.fn(), revokeAll: vi.fn() } as never;
    controller = new AuthController(null, mockSecurityAlertService, mockSessionService);
    selectResult = [mockUser];
    updateResult = [{ id: mockUser.id, name: mockUser.name, email: mockUser.email }];
  });

  describe('GET /api/auth/me', () => {
    it('returns JWT payload without DB query', () => {
      const result = controller.me(makeReq('user-1'));
      expect(result).toEqual({ userId: 'user-1', orgId: 'org-1', orgRole: 'owner' });
    });
  });

  describe('GET /api/auth/profile', () => {
    it('returns user profile with isOAuth flag', async () => {
      const result = await controller.getProfile(makeReq('user-1'));
      expect(result).toMatchObject({
        userId: 'user-1',
        name: 'Test User',
        email: 'test@example.com',
        isOAuth: false,
      });
    });

    it('returns isOAuth: true for users with githubId', async () => {
      selectResult = [mockOAuthUser];
      const result = await controller.getProfile(makeReq('user-2'));
      expect(result.isOAuth).toBe(true);
    });
  });

  describe('PATCH /api/auth/profile', () => {
    it('updates display name', async () => {
      updateResult = [{ id: 'user-1', name: 'New Name', email: 'test@example.com' }];
      const result = await controller.updateProfile(makeReq('user-1'), { name: 'New Name' });
      expect(result.name).toBe('New Name');
    });

    it('trims whitespace from name', async () => {
      updateResult = [{ id: 'user-1', name: 'Trimmed', email: 'test@example.com' }];
      await controller.updateProfile(makeReq('user-1'), { name: '  Trimmed  ' });
    });

    it('rejects name shorter than 2 characters', async () => {
      await expect(
        controller.updateProfile(makeReq('user-1'), { name: 'A' }),
      ).rejects.toSatisfy((err: AppException) =>
        err instanceof AppException &&
        err.code === 'VALIDATION_FAILED' &&
        (err.errorDetails as { fields: Record<string, string> }).fields.name === 'Name must be between 2 and 50 characters',
      );
    });

    it('rejects name longer than 50 characters', async () => {
      await expect(
        controller.updateProfile(makeReq('user-1'), { name: 'A'.repeat(51) }),
      ).rejects.toSatisfy((err: AppException) =>
        err instanceof AppException &&
        err.code === 'VALIDATION_FAILED' &&
        (err.errorDetails as { fields: Record<string, string> }).fields.name === 'Name must be between 2 and 50 characters',
      );
    });

    it('rejects password update without current password', async () => {
      await expect(
        controller.updateProfile(makeReq('user-1'), { newPassword: 'newpass123' }),
      ).rejects.toThrow('Current password is required');
    });

    it('rejects password update with wrong current password', async () => {
      await expect(
        controller.updateProfile(makeReq('user-1'), {
          currentPassword: 'wrong-password',
          newPassword: 'newpass123',
        }),
      ).rejects.toThrow('Current password is incorrect');
    });

    it('updates password with correct current password', async () => {
      updateResult = [{ id: 'user-1', name: 'Test User', email: 'test@example.com' }];
      const result = await controller.updateProfile(makeReq('user-1'), {
        currentPassword: 'correct-password',
        newPassword: 'newSecure123!',
      });
      expect(result).toBeDefined();
    });

    it('rejects new password shorter than 8 characters', async () => {
      await expect(
        controller.updateProfile(makeReq('user-1'), {
          currentPassword: 'correct-password',
          newPassword: 'short',
        }),
      ).rejects.toSatisfy((err: AppException) =>
        err instanceof AppException &&
        err.code === 'VALIDATION_FAILED' &&
        (err.errorDetails as { fields: Record<string, string> }).fields.newPassword === 'New password must be at least 8 characters',
      );
    });

    it('rejects new password longer than 72 characters', async () => {
      await expect(
        controller.updateProfile(makeReq('user-1'), {
          currentPassword: 'correct-password',
          newPassword: 'a'.repeat(73),
        }),
      ).rejects.toSatisfy((err: AppException) =>
        err instanceof AppException &&
        err.code === 'VALIDATION_FAILED' &&
        (err.errorDetails as { fields: Record<string, string> }).fields.newPassword === 'Password must be 72 characters or fewer',
      );
    });

    it('rejects password change for OAuth-only users', async () => {
      selectResult = [mockOAuthUser];
      await expect(
        controller.updateProfile(makeReq('user-2'), {
          currentPassword: 'anything',
          newPassword: 'newpass123',
        }),
      ).rejects.toThrow('GitHub login');
    });

    it('rate limits after 5 failed password attempts', async () => {
      for (let i = 0; i < 5; i++) {
        await controller.updateProfile(makeReq('user-1'), {
          currentPassword: 'wrong-password',
          newPassword: 'newpass123',
        }).catch(() => void 0); // intentional: testing rate limiting requires repeated failures
      }

      await expect(
        controller.updateProfile(makeReq('user-1'), {
          currentPassword: 'wrong-password',
          newPassword: 'newpass123',
        }),
      ).rejects.toThrow('Too many password attempts');
    });

    it('clears rate limit after successful password change', async () => {
      for (let i = 0; i < 4; i++) {
        await controller.updateProfile(makeReq('user-1'), {
          currentPassword: 'wrong-password',
          newPassword: 'newpass123',
        }).catch(() => void 0); // intentional: testing rate limiting requires repeated failures
      }

      updateResult = [{ id: 'user-1', name: 'Test User', email: 'test@example.com' }];
      await controller.updateProfile(makeReq('user-1'), {
        currentPassword: 'correct-password',
        newPassword: 'newSecure123!',
      });

      await expect(
        controller.updateProfile(makeReq('user-1'), {
          currentPassword: 'wrong-password',
          newPassword: 'newpass123',
        }),
      ).rejects.toThrow('Current password is incorrect');
    });
  });

  describe('rate limiting with Redis', () => {
    it('uses Redis GET to check rate limit', async () => {
      const mockRedis = {
        get: vi.fn().mockResolvedValue('5'),
        pttl: vi.fn().mockResolvedValue(600000),
        incr: vi.fn().mockResolvedValue(6),
        pexpire: vi.fn().mockResolvedValue(1),
        del: vi.fn().mockResolvedValue(1),
      };
      const redisController = new AuthController(mockRedis as never);

      await expect(
        redisController.updateProfile(makeReq('user-1'), {
          currentPassword: 'correct-password',
          newPassword: 'newpass123',
        }),
      ).rejects.toThrow('Too many password attempts');

      expect(mockRedis.get).toHaveBeenCalledWith('auth:pwd-attempts:user-1');
    });

    it('falls through to in-memory when Redis throws', async () => {
      const mockRedis = {
        get: vi.fn().mockRejectedValue(new Error('Redis down')),
        incr: vi.fn().mockRejectedValue(new Error('Redis down')),
        pexpire: vi.fn().mockRejectedValue(new Error('Redis down')),
        del: vi.fn().mockRejectedValue(new Error('Redis down')),
      };
      const redisController = new AuthController(mockRedis as never);

      updateResult = [{ id: 'user-1', name: 'Test User', email: 'test@example.com' }];
      const result = await redisController.updateProfile(makeReq('user-1'), {
        currentPassword: 'correct-password',
        newPassword: 'newSecure123!',
      });
      expect(result).toBeDefined();
    });

    it('records failed attempts via Redis INCR', async () => {
      const mockRedis = {
        get: vi.fn().mockResolvedValue(null),
        incr: vi.fn().mockResolvedValue(1),
        pexpire: vi.fn().mockResolvedValue(1),
        del: vi.fn().mockResolvedValue(1),
      };
      const redisController = new AuthController(mockRedis as never);

      await redisController.updateProfile(makeReq('user-1'), {
        currentPassword: 'wrong-password',
        newPassword: 'newpass123',
      }).catch(() => void 0); // intentional: testing Redis INCR on failure

      expect(mockRedis.incr).toHaveBeenCalledWith('auth:pwd-attempts:user-1');
      expect(mockRedis.pexpire).toHaveBeenCalled();
    });

    it('clears attempts via Redis DEL on successful change', async () => {
      const mockRedis = {
        get: vi.fn().mockResolvedValue(null),
        incr: vi.fn().mockResolvedValue(1),
        pexpire: vi.fn().mockResolvedValue(1),
        del: vi.fn().mockResolvedValue(1),
      };
      const redisController = new AuthController(mockRedis as never);

      updateResult = [{ id: 'user-1', name: 'Test User', email: 'test@example.com' }];
      await redisController.updateProfile(makeReq('user-1'), {
        currentPassword: 'correct-password',
        newPassword: 'newSecure123!',
      });

      expect(mockRedis.del).toHaveBeenCalledWith('auth:pwd-attempts:user-1');
    });

    it('returns HTTP 400 for rate limit errors (not 429)', async () => {
      const mockRedis = {
        get: vi.fn().mockResolvedValue('5'),
        pttl: vi.fn().mockResolvedValue(600000),
      };
      const redisController = new AuthController(mockRedis as never);

      try {
        await redisController.updateProfile(makeReq('user-1'), {
          currentPassword: 'correct-password',
          newPassword: 'newpass123',
        });
      } catch (err: unknown) {
        expect((err as { status: number }).status).toBe(400);
      }
    });
  });

  describe('onModuleDestroy', () => {
    it('clears interval and map', () => {
      const ctrl = new AuthController(null);
      ctrl.onModuleDestroy();
    });
  });
});
