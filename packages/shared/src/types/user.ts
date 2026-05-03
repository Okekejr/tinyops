export type OrgRole = 'owner' | 'admin' | 'member';

export type PlanType = 'free' | 'pro' | 'team' | 'business';

export type PaymentStatus = 'active' | 'past_due' | 'unpaid';

export interface User {
  id: string;
  email: string;
  name?: string;
  avatarUrl?: string;
  githubId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
  ownerId: string;
  plan: PlanType;
  paymentStatus: PaymentStatus;
  paymentFailedAt?: string;
  paymentFailAttempts: number;
  downgradeNotifiedAt?: string;
  timezone: string;
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface OrgMember {
  id: string;
  orgId: string;
  userId: string;
  role: OrgRole;
  createdAt: string;
}
