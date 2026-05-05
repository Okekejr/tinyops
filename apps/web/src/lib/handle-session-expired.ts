import { signOut } from 'next-auth/react';
import { ApiError } from './api-client';

let redirecting = false;

export function handleSessionExpired(error: unknown): boolean {
  if (redirecting) return true;
  if (error instanceof ApiError && (error.code === 'SESSION_EXPIRED' || error.status === 401)) {
    redirecting = true;
    const reason = error.message?.includes('invalidated') ? 'invalidated' : 'expired';
    signOut({ callbackUrl: `/login?reason=${reason}` });
    return true;
  }
  return false;
}
