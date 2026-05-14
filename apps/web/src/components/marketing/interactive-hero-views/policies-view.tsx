'use client';

export default function PoliciesView() {
  return (
    <div className="p-5 space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <span className="text-sm font-medium text-[rgb(250_250_252)] block">Policies</span>
          <span className="text-[10px] text-[rgb(113_113_122)]">Protect your repos with merge requirements</span>
        </div>
        <div className="flex gap-2">
          <div className="h-7 px-3 rounded-md bg-[rgb(17_17_21)] border border-[rgb(45_45_51)] flex items-center">
            <span className="text-xs text-[rgb(113_113_122)]">Templates</span>
          </div>
          <div className="h-7 px-3 rounded-md bg-[rgb(16_185_129/0.1)] border border-[rgb(16_185_129/0.2)] flex items-center">
            <span className="text-xs text-[rgb(16_185_129)] font-medium">+ Create Policy</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-lg border border-[rgb(45_45_51)] bg-[rgb(17_17_21)] p-3">
          <span className="text-[10px] text-[rgb(113_113_122)] block mb-1">Compliance</span>
          <span className="text-xl font-bold text-[rgb(16_185_129)]">92%</span>
        </div>
        <div className="rounded-lg border border-[rgb(45_45_51)] bg-[rgb(17_17_21)] p-3">
          <span className="text-[10px] text-[rgb(113_113_122)] block mb-1">Active</span>
          <span className="text-xl font-bold text-[rgb(250_250_252)]">5</span>
        </div>
        <div className="rounded-lg border border-amber-400/20 bg-amber-400/[0.03] p-3">
          <span className="text-[10px] text-[rgb(113_113_122)] block mb-1">Need attention</span>
          <span className="text-xl font-bold text-amber-400">2</span>
        </div>
      </div>

      <div className="flex gap-3 border-b border-[rgb(45_45_51/0.5)] pb-2">
        {[{ label: 'All', count: 5, active: true }, { label: 'Attention', count: 2, active: false }, { label: 'Active', count: 5, active: false }].map((tab) => (
          <span key={tab.label} className={`text-xs ${tab.active ? 'text-[rgb(16_185_129)] font-medium' : 'text-[rgb(113_113_122)]'}`}>
            {tab.label} <span className="text-[10px]">({tab.count})</span>
          </span>
        ))}
      </div>

      <div className="space-y-1.5">
        {[
          { name: 'Require 2 approvals', enforcement: 'require', rate: 96, status: 'healthy', repo: 3 },
          { name: 'Coverage > 80%', enforcement: 'warn', rate: 84, status: 'attention', repo: 2 },
          { name: 'No force push to main', enforcement: 'require', rate: 100, status: 'healthy', repo: 3 },
          { name: 'Deploy window M-F 9-5', enforcement: 'require', rate: 100, status: 'healthy', repo: 1 },
          { name: 'PR title format', enforcement: 'observe', rate: 71, status: 'attention', repo: 3 },
        ].map((p) => (
          <div key={p.name} className="flex items-center gap-3 rounded-lg border border-[rgb(45_45_51)] bg-[rgb(17_17_21)] px-3.5 py-3">
            <div className={`h-2 w-2 rounded-full ${p.status === 'healthy' ? 'bg-[rgb(16_185_129)]' : 'bg-amber-400'}`} />
            <div className="flex-1 min-w-0">
              <span className="text-xs font-medium text-[rgb(250_250_252)] block">{p.name}</span>
              <span className="text-[10px] text-[rgb(113_113_122)]">{p.repo} repos</span>
            </div>
            <span className={`text-[10px] px-2 py-0.5 rounded font-medium ${
              p.enforcement === 'require' ? 'bg-red-500/10 text-red-400' :
              p.enforcement === 'warn' ? 'bg-amber-500/10 text-amber-400' :
              'bg-[rgb(26_26_31)] text-[rgb(113_113_122)]'
            }`}>{p.enforcement}</span>
            <div className="w-16 flex items-center gap-1.5">
              <div className="flex-1 h-1.5 rounded-full bg-[rgb(26_26_31)] overflow-hidden">
                <div className={`h-full rounded-full ${p.rate >= 90 ? 'bg-[rgb(16_185_129)]' : 'bg-amber-400'}`} style={{ width: `${p.rate}%` }} />
              </div>
              <span className="text-[10px] text-[rgb(113_113_122)] w-7 text-right">{p.rate}%</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
