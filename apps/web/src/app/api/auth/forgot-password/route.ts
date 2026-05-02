import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { createElement } from 'react';
import { getDb, users, passwordResetTokens } from '@tinyops/db';
import { sendEmail, PasswordReset, OauthLoginHelp } from '@tinyops/email';
import { eq, and, gte } from 'drizzle-orm';

const ipRequestMap = new Map<string, { count: number; resetAt: number }>();
const IP_RATE_LIMIT = 10;
const IP_WINDOW_MS = 3600000;
const EMAIL_RATE_LIMIT = 3;
const MAP_SIZE_LIMIT = 10000;
const MIN_RESPONSE_MS = 1500;

function checkIpRateLimit(ip: string): boolean {
  if (ipRequestMap.size > MAP_SIZE_LIMIT) {
    ipRequestMap.clear();
  }
  const now = Date.now();
  const entry = ipRequestMap.get(ip);
  if (!entry || now > entry.resetAt) {
    ipRequestMap.set(ip, { count: 1, resetAt: now + IP_WINDOW_MS });
    return true;
  }
  if (entry.count >= IP_RATE_LIMIT) return false;
  entry.count++;
  return true;
}

export async function POST(request: NextRequest) {
  const startTime = Date.now();
  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';

  if (!checkIpRateLimit(ip)) {
    const elapsed = Date.now() - startTime;
    if (elapsed < MIN_RESPONSE_MS) {
      await new Promise((r) => setTimeout(r, MIN_RESPONSE_MS - elapsed));
    }
    return NextResponse.json(
      { error: 'Too many requests' },
      { status: 429 },
    );
  }

  let email: string;
  try {
    const body = await request.json();
    email = body.email?.toLowerCase()?.trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ success: true });
    }
  } catch {
    return NextResponse.json({ success: true });
  }

  const processReset = async () => {
    const db = getDb();
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (!user) return;

    const oneHourAgo = new Date(Date.now() - 3600000);
    const recentTokens = await db
      .select()
      .from(passwordResetTokens)
      .where(
        and(
          eq(passwordResetTokens.userId, user.id),
          gte(passwordResetTokens.createdAt, oneHourAgo),
          eq(passwordResetTokens.used, false),
        ),
      );

    if (recentTokens.length >= EMAIL_RATE_LIMIT) return;

    if (!user.passwordHash && user.githubId) {
      const loginUrl = `${process.env.NEXTAUTH_URL || 'https://tinyops.cc'}/login`;
      await sendEmail({
        to: email,
        subject: 'Sign in to TinyOps',
        react: createElement(OauthLoginHelp, {
          provider: 'GitHub',
          loginUrl,
          appUrl: process.env.NEXTAUTH_URL || 'https://tinyops.cc',
        }),
      });
      return;
    }

    if (!user.passwordHash) return;

    await db
      .update(passwordResetTokens)
      .set({ used: true })
      .where(
        and(
          eq(passwordResetTokens.userId, user.id),
          eq(passwordResetTokens.used, false),
        ),
      );

    const token = crypto.randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + 3600000);

    await db.insert(passwordResetTokens).values({
      userId: user.id,
      token,
      expiresAt,
    });

    try {
      await sendEmail({
        to: email,
        subject: 'Reset your TinyOps password',
        react: createElement(PasswordReset, {
          resetUrl: `${process.env.NEXTAUTH_URL || 'https://tinyops.cc'}/reset-password?token=${token}`,
          expiresIn: '1 hour',
          userEmail: email,
        }),
      });
    } catch (emailErr) {
      try {
        await db
          .delete(passwordResetTokens)
          .where(eq(passwordResetTokens.token, token));
      } catch {
        // Token cleanup failed — orphaned token will expire in 1 hour
      }
      throw emailErr;
    }
  };

  try {
    await processReset();
  } catch (err) {
    console.error('[forgot-password] Reset failed:', {
      email: email.replace(/(.{2}).*(@.*)/, '$1***$2'),
      error: err instanceof Error ? err.message : 'Unknown error',
      timestamp: new Date().toISOString(),
    });
  }

  const elapsed = Date.now() - startTime;
  if (elapsed < MIN_RESPONSE_MS) {
    await new Promise((r) => setTimeout(r, MIN_RESPONSE_MS - elapsed));
  }

  return NextResponse.json({ success: true });
}
