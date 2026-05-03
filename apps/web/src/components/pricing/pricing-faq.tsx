'use client';

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Plus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { BILLING_FAQS } from '@/lib/pricing-data';

export function PricingFaq() {
  const [openId, setOpenId] = useState<number | null>(null);

  return (
    <section className="py-16 px-6">
      <div className="max-w-2xl mx-auto">
        <h2 className="text-lg font-semibold text-content-primary mb-8 text-center">
          Billing questions
        </h2>

        <div className="space-y-2">
          {BILLING_FAQS.map((faq, i) => {
            const isOpen = openId === i;
            return (
              <div key={i} className="rounded-xl border border-edge overflow-hidden">
                <button
                  onClick={() => setOpenId(isOpen ? null : i)}
                  aria-expanded={isOpen}
                  className="flex items-center justify-between w-full px-5 py-4 text-left"
                >
                  <span className="text-sm font-medium text-content-primary pr-4">{faq.q}</span>
                  <Plus className={cn(
                    'h-4 w-4 text-content-tertiary shrink-0 transition-transform duration-200',
                    isOpen && 'rotate-45',
                  )} />
                </button>
                <AnimatePresence initial={false}>
                  {isOpen && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.2 }}
                    >
                      <p className="px-5 pb-4 text-sm text-content-tertiary leading-relaxed">
                        {faq.a}
                      </p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
