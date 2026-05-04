import { Suspense } from 'react';
import { isGitHubOAuthConfigured } from '@/env';
import { SignupForm } from './_components/signup-form';

export default function SignupPage() {
  return (
    <Suspense fallback={
      <div className="animate-pulse text-sm text-content-tertiary">Loading...</div>
    }>
      <SignupForm githubEnabled={isGitHubOAuthConfigured()} />
    </Suspense>
  );
}
