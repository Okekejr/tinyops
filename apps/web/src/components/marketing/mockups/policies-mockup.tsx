import { Check, X } from 'lucide-react';

export function PoliciesMockup() {
  return (
    <div className="rounded-lg border border-edge bg-surface-primary/50 p-3 space-y-2">
      <div className="flex items-center gap-2 text-[10px] text-content-tertiary border-b border-edge pb-2 mb-1">
        <div className="h-4 w-4 rounded-full bg-surface-secondary flex items-center justify-center">
          <span className="text-[7px]">PR</span>
        </div>
        <span className="font-medium text-content-primary">feat/user-settings</span>
        <span className="ml-auto">#142</span>
      </div>

      {[
        { name: 'min-test-coverage', status: 'pass', detail: '87% coverage (≥ 80%)' },
        { name: 'require-2-approvals', status: 'pass', detail: '2/2 approvals received' },
        { name: 'no-direct-main-push', status: 'pass', detail: 'PR-based merge' },
      ].map((check) => (
        <div key={check.name} className="flex items-center gap-2">
          <div className={`h-4 w-4 rounded-full flex items-center justify-center shrink-0 ${
            check.status === 'pass' ? 'bg-[#28c840]/10' : 'bg-[#ff5f57]/10'
          }`}>
            {check.status === 'pass'
              ? <Check className="h-2.5 w-2.5 text-[#28c840]" />
              : <X className="h-2.5 w-2.5 text-[#ff5f57]" />
            }
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[9px] font-medium text-content-primary">{check.name}</p>
            <p className="text-[8px] text-content-tertiary">{check.detail}</p>
          </div>
        </div>
      ))}

      <div className="pt-1 border-t border-edge mt-1">
        <div className="flex items-center gap-1.5">
          <div className="h-3 w-3 rounded-full bg-[#28c840] flex items-center justify-center">
            <Check className="h-2 w-2 text-surface-primary" />
          </div>
          <span className="text-[9px] font-medium text-[#28c840]">All checks passed — ready to merge</span>
        </div>
      </div>
    </div>
  );
}
