'use client';

import { useState } from 'react';
import { Tooltip } from '@/components/ui/tooltip';
import { useValidationWarnings } from '@/hooks/use-validation-warnings';
import { RuleConfigErrorDetail } from './rule-config-error-detail';

interface RuleConfigStatusProps {
  ruleId: string;
}

export function RuleConfigStatus({ ruleId }: RuleConfigStatusProps) {
  const { getWarningsForRule } = useValidationWarnings();
  const warnings = getWarningsForRule(ruleId);
  const [expanded, setExpanded] = useState(false);

  if (warnings.length === 0) return null;

  return (
    <div>
      <Tooltip content="Configuration needs attention — rule is skipped during evaluation">
        <button
          className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] -m-2 p-2 rounded-md hover:bg-warning/10 transition-colors duration-150"
          onClick={() => setExpanded(!expanded)}
          onKeyDown={(e) => { if (e.key === 'Escape' && expanded) setExpanded(false); }}
          aria-expanded={expanded}
          aria-controls={`config-detail-${ruleId}`}
          aria-label="View configuration issue"
        >
          <span className="h-2 w-2 rounded-full bg-warning" aria-hidden="true" />
        </button>
      </Tooltip>
      <RuleConfigErrorDetail
        ruleId={ruleId}
        warnings={warnings}
        expanded={expanded}
        onCollapse={() => setExpanded(false)}
      />
    </div>
  );
}
