'use client';

import { motion } from 'framer-motion';
import { GSAPReveal } from '@/components/motion/gsap-animations';
import {
  GitPullRequest,
  DollarSign,
  Rocket,
  Workflow,
  ShieldCheck,
  Clock,
} from 'lucide-react';

interface Feature {
  icon: React.ReactNode;
  title: string;
  description: string;
}

const features: Feature[] = [
  {
    icon: <GitPullRequest className="h-5 w-5" />,
    title: 'PR Health',
    description:
      'Enforce merge standards. Block stale PRs, require reviews, catch risky Friday merges before they land.',
  },
  {
    icon: <DollarSign className="h-5 w-5" />,
    title: 'Cost Guard',
    description:
      'Enforce budget limits. Kill cost spikes the moment they breach your threshold.',
  },
  {
    icon: <Rocket className="h-5 w-5" />,
    title: 'Deploy Safety',
    description:
      'Enforce deploy windows. Production pushes outside approved hours get blocked and your team gets notified.',
  },
  {
    icon: <Workflow className="h-5 w-5" />,
    title: 'Rule Engine',
    description:
      'Define enforcement logic in YAML or the visual builder. No code required.',
  },
  {
    icon: <ShieldCheck className="h-5 w-5" />,
    title: 'Policy Enforcement',
    description:
      'Approval gates, coverage thresholds, and naming conventions enforced on every push.',
  },
  {
    icon: <Clock className="h-5 w-5" />,
    title: 'Schedules',
    description:
      'Context-aware enforcement. Rules respect freeze windows, incidents, and business hours automatically.',
  },
];

const containerVariants = {
  hidden: {},
  visible: {
    transition: { staggerChildren: 0.08 },
  },
};

const itemVariants = {
  hidden: { opacity: 0, y: 20 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.5, ease: [0.16, 1, 0.3, 1] } },
};

export function ScrollFeatures() {
  return (
    <section className="py-24 md:py-32 px-6">
      <div className="max-w-5xl mx-auto">
        {/* Header */}
        <GSAPReveal className="text-center mb-14 md:mb-20">
          <h2 className="text-3xl md:text-4xl lg:text-5xl font-bold text-content-primary tracking-tight leading-[1.1]">
            Enforce. Detect. Govern. Observe.
            <br />
            All on autopilot.
          </h2>
        </GSAPReveal>

        {/* 3x2 grid */}
        <motion.div
          variants={containerVariants}
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true, margin: '-80px' }}
          className="grid grid-cols-2 md:grid-cols-3 gap-x-6 gap-y-10 md:gap-x-12 md:gap-y-16"
        >
          {features.map((feature) => (
            <motion.div key={feature.title} variants={itemVariants} className="space-y-3">
              <div className="text-content-secondary">{feature.icon}</div>
              <h3 className="text-base font-semibold text-content-primary">{feature.title}</h3>
              <p className="text-sm text-content-tertiary leading-relaxed">
                {feature.description}
              </p>
            </motion.div>
          ))}
        </motion.div>
      </div>
    </section>
  );
}
