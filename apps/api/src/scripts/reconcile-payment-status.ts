import { getDb, organizations } from '@tinyops/db';
import { eq, isNotNull } from 'drizzle-orm';
import Stripe from 'stripe';

async function reconcile() {
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
  const db = getDb();

  const orgsWithStripe = await db
    .select({
      id: organizations.id,
      name: organizations.name,
      plan: organizations.plan,
      stripeSubscriptionId: organizations.stripeSubscriptionId,
      paymentStatus: organizations.paymentStatus,
    })
    .from(organizations)
    .where(isNotNull(organizations.stripeSubscriptionId));

  console.log(`Found ${orgsWithStripe.length} orgs with Stripe subscriptions`);

  const mismatches: Array<{
    orgId: string; orgName: string; dbStatus: string; stripeStatus: string; action: string;
  }> = [];

  for (const org of orgsWithStripe) {
    await new Promise((r) => setTimeout(r, 100));

    try {
      const sub = await stripe.subscriptions.retrieve(org.stripeSubscriptionId!);
      const stripeStatus = sub.status;
      const dbStatus = org.paymentStatus ?? 'active';

      if (stripeStatus === 'past_due' && dbStatus === 'active') {
        mismatches.push({ orgId: org.id, orgName: org.name, dbStatus, stripeStatus, action: 'SET past_due' });
      } else if ((stripeStatus === 'unpaid' || stripeStatus === 'canceled') && dbStatus === 'active') {
        mismatches.push({ orgId: org.id, orgName: org.name, dbStatus, stripeStatus, action: 'SET unpaid (needs manual review)' });
      }
    } catch (err) {
      console.warn(`Failed to fetch subscription for org ${org.id}: ${(err as Error).message}`);
    }
  }

  console.log('\n--- Mismatches ---');
  if (mismatches.length === 0) {
    console.log('No mismatches found.');
  } else {
    console.table(mismatches);
    console.log('\nTo apply safe fixes, pass --apply flag');
  }

  if (process.argv.includes('--apply')) {
    for (const m of mismatches) {
      if (m.action === 'SET past_due') {
        await db.update(organizations).set({
          paymentStatus: 'past_due',
          paymentFailedAt: new Date(),
          paymentFailAttempts: 1,
          updatedAt: new Date(),
        }).where(eq(organizations.id, m.orgId));
        console.log(`Updated ${m.orgName} → past_due`);
      } else {
        console.log(`SKIPPED ${m.orgName} — needs manual review (stripe: ${m.stripeStatus})`);
      }
    }
  }
}

reconcile().then(() => process.exit(0)).catch((err) => { console.error(err); process.exit(1); });
