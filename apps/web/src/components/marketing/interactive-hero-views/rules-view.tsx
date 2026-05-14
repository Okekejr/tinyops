'use client';

export default function RulesView() {
  return (
    <div className="p-5 space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <span className="text-sm font-medium text-[rgb(250_250_252)] block">Your rules</span>
          <span className="text-[10px] text-[rgb(113_113_122)]">6 rules configured · 2 from PR Health</span>
        </div>
        <div className="h-7 px-3 rounded-md bg-[rgb(16_185_129/0.1)] border border-[rgb(16_185_129/0.2)] flex items-center">
          <span className="text-xs text-[rgb(16_185_129)] font-medium">+ New Rule</span>
        </div>
      </div>

      <div className="flex gap-4 text-[10px]">
        <span className="text-[rgb(161_161_170)]">Total: <span className="text-[rgb(250_250_252)] font-medium">6</span></span>
        <span className="text-red-400">Failing: <span className="font-medium">1</span></span>
        <span className="text-[rgb(113_113_122)]">Last run: <span className="text-[rgb(161_161_170)]">2m ago</span></span>
      </div>

      <div className="flex gap-2">
        <div className="flex-1 flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-[rgb(17_17_21)] border border-[rgb(45_45_51)] text-[rgb(113_113_122)]">
          <svg className="h-3 w-3 shrink-0" viewBox="0 0 12 12" fill="none"><circle cx="5" cy="5" r="3.5" stroke="currentColor" strokeWidth="1.2" /><path d="M8 8L10.5 10.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" /></svg>
          <span className="text-[10px]">Search rules...</span>
        </div>
        <div className="flex gap-1">
          {['All 6', 'PR Health', 'Cost'].map((f, i) => (
            <div key={f} className={`h-7 px-2 rounded-md text-[10px] flex items-center ${i === 0 ? 'bg-[rgb(16_185_129/0.1)] text-[rgb(16_185_129)] font-medium border border-[rgb(16_185_129/0.2)]' : 'bg-[rgb(17_17_21)] text-[rgb(113_113_122)] border border-[rgb(45_45_51)]'}`}>
              {f}
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-1.5">
        {[
          { name: 'cost-guard', trigger: 'schedule', mode: 'live', status: 'success', runs: 48, last: '2m' },
          { name: 'pr-health-check', trigger: 'webhook', mode: 'live', status: 'success', runs: 124, last: '5m' },
          { name: 'deploy-safety', trigger: 'event', mode: 'live', status: 'failure', runs: 7, last: '12m' },
          { name: 'stale-pr-notify', trigger: 'schedule', mode: 'live', status: 'success', runs: 31, last: '1h' },
          { name: 'coverage-gate', trigger: 'webhook', mode: 'shadow', status: 'success', runs: 12, last: '20m' },
          { name: 'release-announce', trigger: 'event', mode: 'live', status: 'success', runs: 15, last: '3h' },
        ].map((rule) => (
          <div key={rule.name} className="flex items-center gap-3 rounded-lg border border-[rgb(45_45_51)] bg-[rgb(17_17_21)] px-3.5 py-3">
            <div className={`h-2 w-2 rounded-full ${
              rule.mode === 'shadow' ? 'bg-purple-400' :
              rule.status === 'success' ? 'bg-[rgb(16_185_129)]' : 'bg-red-400'
            }`} />
            <span className="text-[10px] md:text-xs font-mono font-medium text-[rgb(250_250_252)] flex-1 truncate">{rule.name}</span>
            <span className={`text-[10px] px-2 py-0.5 rounded font-medium ${
              rule.mode === 'live' ? 'bg-[rgb(16_185_129/0.1)] text-[rgb(16_185_129)]' :
              'bg-purple-500/10 text-purple-400'
            }`}>{rule.mode === 'shadow' ? 'watch' : rule.mode}</span>
            <span className="text-[10px] text-[rgb(113_113_122)] w-14">{rule.trigger}</span>
            <span className={`text-[10px] w-12 text-right font-medium ${rule.status === 'failure' ? 'text-red-400' : 'text-[rgb(113_113_122)]'}`}>{rule.status}</span>
            <span className="text-[10px] text-[rgb(113_113_122)] w-8 text-right">{rule.last}</span>
            <span className="text-[10px] text-[rgb(113_113_122)] w-12 text-right">{rule.runs} runs</span>
          </div>
        ))}
      </div>
    </div>
  );
}
