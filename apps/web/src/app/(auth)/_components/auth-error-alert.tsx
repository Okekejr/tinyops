'use client';

import { motion } from 'framer-motion';
import { AlertCircle } from 'lucide-react';

interface AuthErrorAlertProps {
  children: React.ReactNode;
}

export function AuthErrorAlert({ children }: AuthErrorAlertProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      className="flex items-start gap-2.5 rounded-lg bg-danger/5 px-3.5 py-3 ring-1 ring-inset ring-danger/10"
      role="alert"
    >
      <div className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-danger/15">
        <AlertCircle className="h-2.5 w-2.5 text-danger" />
      </div>
      <div className="flex-1">{children}</div>
    </motion.div>
  );
}
