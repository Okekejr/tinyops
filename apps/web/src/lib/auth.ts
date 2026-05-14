import { env, isGitHubOAuthConfigured } from '@/env';
import { AuthOptions } from 'next-auth';
import { PASSWORD_MIN_LENGTH, validatePassword } from './auth-constants';
import CredentialsProvider from 'next-auth/providers/credentials';
import GitHubProvider from 'next-auth/providers/github';
import { compare, hash } from 'bcryptjs';
import { getDb, users, organizations, orgMembers, teamInvitations } from '@tinyops/db';
import { eq, and, gt } from 'drizzle-orm';

declare module 'next-auth' {
  interface User {
    id: string;
    defaultOrgId?: string;
    orgRole?: string;
  }

  interface Session {
    user: {
      id: string;
      orgId: string;
      orgRole: string;
      email?: string | null;
      name?: string | null;
      image?: string | null;
    };
    accessToken: string;
  }
}

declare module 'next-auth/jwt' {
  interface JWT {
    userId: string;
    orgId: string;
    orgRole: string;
    name?: string | null;
  }
}

function generateSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 100);
}

async function findOrCreateOrgForUser(userId: string, email: string) {
  const db = getDb();

  const existingMembership = await db
    .select()
    .from(orgMembers)
    .where(eq(orgMembers.userId, userId))
    .limit(1);

  if (existingMembership.length > 0) {
    const org = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, existingMembership[0].orgId))
      .limit(1);
    return { orgId: org[0].id, orgRole: existingMembership[0].role };
  }

  const [pendingInvite] = await db
    .select()
    .from(teamInvitations)
    .where(
      and(
        eq(teamInvitations.email, email),
        eq(teamInvitations.status, 'pending'),
        gt(teamInvitations.expiresAt, new Date()),
      ),
    )
    .limit(1);

  if (pendingInvite) {
    await db.transaction(async (tx) => {
      await tx
        .update(teamInvitations)
        .set({ status: 'accepted', acceptedAt: new Date() })
        .where(eq(teamInvitations.id, pendingInvite.id));

      await tx.insert(orgMembers).values({
        orgId: pendingInvite.orgId,
        userId,
        role: pendingInvite.role,
      });
    });

    return { orgId: pendingInvite.orgId, orgRole: pendingInvite.role };
  }

  const orgName = `${email.split('@')[0]}'s workspace`;
  const slug = generateSlug(orgName) + '-' + Date.now().toString(36);

  const [org] = await db
    .insert(organizations)
    .values({ name: orgName, slug, ownerId: userId })
    .returning();

  await db.insert(orgMembers).values({
    orgId: org.id,
    userId,
    role: 'owner',
  });

  return { orgId: org.id, orgRole: 'owner' };
}

export const authOptions: AuthOptions = {
  providers: [
    CredentialsProvider({
      name: 'credentials',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
        action: { label: 'Action', type: 'text' },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) return null;

        const db = getDb();
        const [existing] = await db
          .select()
          .from(users)
          .where(eq(users.email, credentials.email))
          .limit(1);

        if (credentials.action === 'signup') {
          if (existing) throw new Error('Email already registered');
          const pwCheck = validatePassword(credentials.password);
          if (!pwCheck.valid) throw new Error(pwCheck.error!);
          const passwordHash = await hash(credentials.password, 12);
          const [user] = await db
            .insert(users)
            .values({
              email: credentials.email,
              passwordHash,
              name: credentials.email.split('@')[0],
            })
            .returning();
          const { orgId, orgRole } = await findOrCreateOrgForUser(user.id, user.email);
          return { id: user.id, email: user.email, name: user.name, defaultOrgId: orgId, orgRole, isNewUser: true };
        }

        if (existing && !existing.passwordHash && existing.githubId) {
          throw new Error('github-only-account');
        }
        if (!existing || !existing.passwordHash) return null;
        const valid = await compare(credentials.password, existing.passwordHash);
        if (!valid) return null;

        const { orgId, orgRole } = await findOrCreateOrgForUser(existing.id, existing.email);
        return {
          id: existing.id,
          email: existing.email,
          name: existing.name,
          defaultOrgId: orgId,
          orgRole,
        };
      },
    }),
    ...(isGitHubOAuthConfigured()
      ? [GitHubProvider({
          clientId: env.GITHUB_CLIENT_ID!,
          clientSecret: env.GITHUB_CLIENT_SECRET!,
        })]
      : []),
  ],
  session: { strategy: 'jwt' },
  callbacks: {
    async jwt({ token, user, account, trigger, session }) {
      if (user) {
        token.userId = user.id;
        if (user.defaultOrgId) {
          token.orgId = user.defaultOrgId;
          token.orgRole = user.orgRole ?? 'member';
        }

        if ((user as any).isNewUser && token.orgId) {
          fetch(`${process.env.NEXT_PUBLIC_API_URL}/lifecycle/start`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-internal-secret': env.INTERNAL_API_SECRET ?? '',
            },
            body: JSON.stringify({ userId: token.userId, orgId: token.orgId }),
          }).catch((err) => console.error('[lifecycle] Failed to trigger sequence:', err));
        }
      }

      if (account?.provider === 'github' && account.providerAccountId) {
        const db = getDb();
        let [existingUser] = await db
          .select()
          .from(users)
          .where(eq(users.githubId, account.providerAccountId))
          .limit(1);

        const isNewGitHubUser = !existingUser;
        if (!existingUser) {
          [existingUser] = await db
            .insert(users)
            .values({
              email: token.email!,
              githubId: account.providerAccountId,
              name: token.name ?? undefined,
              avatarUrl: token.picture ?? undefined,
            })
            .returning();
        }

        token.userId = existingUser.id;
        const { orgId, orgRole } = await findOrCreateOrgForUser(
          existingUser.id,
          existingUser.email,
        );
        token.orgId = orgId;
        token.orgRole = orgRole;

        if (isNewGitHubUser) {
          fetch(`${process.env.NEXT_PUBLIC_API_URL}/lifecycle/start`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-internal-secret': env.INTERNAL_API_SECRET ?? '',
            },
            body: JSON.stringify({ userId: existingUser.id, orgId }),
          }).catch((err) => console.error('[lifecycle] Failed to trigger sequence:', err));
        }
      }

      if (trigger === 'update' && session?.name) {
        token.name = session.name;
      }

      return token;
    },
    async session({ session, token }) {
      session.user.id = token.userId;
      session.user.orgId = token.orgId;
      session.user.orgRole = token.orgRole;
      if (token.name) session.user.name = token.name;

      const jwt = await import('jsonwebtoken');
      session.accessToken = jwt.default.sign(
        { userId: token.userId, orgId: token.orgId, orgRole: token.orgRole },
        env.NEXTAUTH_SECRET,
        { algorithm: 'HS256', expiresIn: '24h' },
      );

      return session;
    },
  },
  pages: {
    signIn: '/login',
  },
  secret: env.NEXTAUTH_SECRET,
};
