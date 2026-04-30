import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { getDb, users, passwordResetTokens } from '@tinyops/db';
import { eq, and, gte } from 'drizzle-orm';

const ipRequestMap = new Map<string, { count: number; resetAt: number }>();
const IP_RATE_LIMIT = 10;
const IP_WINDOW_MS = 3600000; // 1 hour
const EMAIL_RATE_LIMIT = 3;
const MAP_SIZE_LIMIT = 10000;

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
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  if (!checkIpRateLimit(ip)) {
    return NextResponse.json({ success: true });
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

  // Fire-and-forget: return immediately for constant response time (timing attack mitigation)
  const processReset = async () => {
    try {
      const db = getDb();
      const [user] = await db
        .select()
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

      if (!user) return;

      // Check per-email rate limit
      const oneHourAgo = new Date(Date.now() - 3600000);
      const recentTokens = await db
        .select()
        .from(passwordResetTokens)
        .where(
          and(
            eq(passwordResetTokens.userId, user.id),
            gte(passwordResetTokens.createdAt, oneHourAgo),
          )
        );

      if (recentTokens.length >= EMAIL_RATE_LIMIT) return;

      // GitHub-only account: send a different email
      if (!user.passwordHash && user.githubId) {
        await sendEmail(
          email,
          'Sign in to TinyOps',
          `Your TinyOps account uses GitHub to sign in.\n\nVisit ${process.env.NEXTAUTH_URL || 'https://tinyops.dev'}/login and click "Continue with GitHub."\n\nIf you didn't request this, you can ignore this email.`
        );
        return;
      }

      // Email user: generate reset token
      if (!user.passwordHash) return;

      // Invalidate existing tokens
      await db
        .update(passwordResetTokens)
        .set({ used: true })
        .where(
          and(
            eq(passwordResetTokens.userId, user.id),
            eq(passwordResetTokens.used, false),
          )
        );

      const token = crypto.randomBytes(32).toString('base64url');
      const expiresAt = new Date(Date.now() + 3600000); // 1 hour

      await db.insert(passwordResetTokens).values({
        userId: user.id,
        token,
        expiresAt,
      });

      const resetUrl = `${process.env.NEXTAUTH_URL || 'https://tinyops.dev'}/reset-password?token=${token}`;
      await sendEmail(
        email,
        'Reset your TinyOps password',
        `You requested a password reset for your TinyOps account.\n\nClick this link to set a new password:\n${resetUrl}\n\nThis link expires in 1 hour.\n\nIf you didn't request this, you can ignore this email.`
      );
    } catch (err) {
      console.error('Password reset error:', err);
    }
  };

  processReset();

  return NextResponse.json({ success: true });
}

async function sendEmail(to: string, subject: string, body: string) {
  const apiKey = process.env.EMAIL_API_KEY;
  const from = process.env.EMAIL_FROM || 'noreply@tinyops.dev';

  if (!apiKey) {
    console.error('EMAIL_API_KEY not configured for web app');
    return;
  }

  await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to,
      subject,
      text: body,
    }),
  });
}
