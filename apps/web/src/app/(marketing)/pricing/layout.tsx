import { Metadata } from 'next';
import { PricingProviders } from './providers';

export const metadata: Metadata = {
  title: 'Pricing — TinyOps',
  description: 'Start free with the full enforcement layer. Upgrade when your team needs governance, approval workflows, and higher execution limits.',
};

export default function PricingLayout({ children }: { children: React.ReactNode }) {
  return <PricingProviders>{children}</PricingProviders>;
}
