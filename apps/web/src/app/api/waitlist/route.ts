import { NextRequest, NextResponse } from 'next/server';
import { createElement } from 'react';
import { z } from 'zod';
import { randomBytes } from 'crypto';
import { getDb, waitlist } from '@tinyops/db';
import { count } from 'drizzle-orm';
import { sendEmail, WaitlistConfirmation } from '@tinyops/email';

const ipRequestMap = new Map<string, { count: number; resetAt: number }>();
const IP_RATE_LIMIT = 5;
const IP_WINDOW_MS = 900_000; // 15 minutes
const MAP_SIZE_LIMIT = 10_000;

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

const signupSchema = z.object({
  email: z.string().trim().email().max(320),
  source: z.string().max(128).optional(),
  honeypot: z.string().optional(),
});

export async function POST(req: NextRequest) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';

  if (!checkIpRateLimit(ip)) {
    return NextResponse.json(
      { error: 'Too many signups from this network. Try again in about 15 minutes, or email hello@tinyops.cc to join directly.' },
      { status: 429 },
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = signupSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Please enter a valid email address.' },
      { status: 400 },
    );
  }

  const { email, source, honeypot } = parsed.data;
  const normalizedEmail = email.toLowerCase();

  if (honeypot) {
    try {
      const db = getDb();
      const [{ value: totalCount }] = await db.select({ value: count() }).from(waitlist);
      return NextResponse.json({ success: true, count: totalCount });
    } catch {
      return NextResponse.json({ success: true, count: 0 });
    }
  }

  try {
    const db = getDb();
    const unsubscribeToken = randomBytes(32).toString('hex');

    const inserted = await db
      .insert(waitlist)
      .values({
        email: normalizedEmail,
        name: null,
        source: source || null,
        unsubscribeToken,
      })
      .onConflictDoNothing({ target: waitlist.email })
      .returning({ id: waitlist.id });

    const [{ value: totalCount }] = await db.select({ value: count() }).from(waitlist);

    if (inserted.length > 0) {
      const unsubscribeUrl = `https://tinyops.cc/api/waitlist/unsubscribe?token=${unsubscribeToken}`;

      sendEmail({
        to: normalizedEmail,
        subject: "You're on the TinyOps waitlist",
        react: createElement(WaitlistConfirmation, { unsubscribeUrl }),
        unsubscribeUrl,
        idempotencyKey: normalizedEmail,
      }).catch((err) => {
        console.error('[waitlist] Failed to send confirmation email', { email: normalizedEmail, err });
      });

      syncToResendAudience(normalizedEmail).catch((err) => {
        console.error('[waitlist] Failed to sync to Resend Audience', { email: normalizedEmail, err });
      });
    }

    return NextResponse.json({ success: true, count: totalCount });
  } catch (err) {
    console.error('[waitlist] Signup failed', { err });
    return NextResponse.json(
      { error: 'Something went wrong. Please try again.' },
      { status: 500 },
    );
  }
}

async function syncToResendAudience(email: string) {
  const audienceId = process.env.RESEND_WAITLIST_AUDIENCE_ID;
  if (!audienceId) return;

  const apiKey = process.env.RESEND_API_KEY ?? process.env.EMAIL_API_KEY;
  if (!apiKey) return;

  const res = await fetch(`https://api.resend.com/audiences/${audienceId}/contacts`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email, unsubscribed: false }),
  });

  if (!res.ok) {
    throw new Error(`Resend Audience API ${res.status}: ${await res.text()}`);
  }
}
