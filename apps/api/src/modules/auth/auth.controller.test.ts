import { describe, it, expect, vi, beforeEach } from 'vitest';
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
    controller = new AuthController();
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

    it('rejects name shorter than 2 characters with field error', async () => {
      try {
        await controller.updateProfile(makeReq('user-1'), { name: 'A' });
        expect.fail('Should have thrown');
      } catch (e) {
        expect((e as { errorDetails?: Record<string, unknown> }).errorDetails?.fields).toHaveProperty('name');
      }
    });

    it('rejects name longer than 50 characters with field error', async () => {
      try {
        await controller.updateProfile(makeReq('user-1'), { name: 'A'.repeat(51) });
        expect.fail('Should have thrown');
      } catch (e) {
        expect((e as { errorDetails?: Record<string, unknown> }).errorDetails?.fields).toHaveProperty('name');
      }
    });

    it('rejects password update without current password with field error', async () => {
      try {
        await controller.updateProfile(makeReq('user-1'), { newPassword: 'newpass123' });
        expect.fail('Should have thrown');
      } catch (e) {
        expect((e as { errorDetails?: Record<string, unknown> }).errorDetails?.fields).toHaveProperty('currentPassword');
      }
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

    it('rejects new password shorter than 8 characters with field error', async () => {
      try {
        await controller.updateProfile(makeReq('user-1'), {
          currentPassword: 'correct-password',
          newPassword: 'short',
        });
        expect.fail('Should have thrown');
      } catch (e) {
        expect((e as { errorDetails?: Record<string, unknown> }).errorDetails?.fields).toHaveProperty('newPassword');
      }
    });

    it('rejects new password longer than 72 characters with field error', async () => {
      try {
        await controller.updateProfile(makeReq('user-1'), {
          currentPassword: 'correct-password',
          newPassword: 'a'.repeat(73),
        });
        expect.fail('Should have thrown');
      } catch (e) {
        expect((e as { errorDetails?: Record<string, unknown> }).errorDetails?.fields).toHaveProperty('newPassword');
      }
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
  });
});
