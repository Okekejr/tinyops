'use client';

export default function CostGuardView() {
  return (
    <div className="p-5 space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <span className="text-sm font-medium text-[rgb(250_250_252)] block">Cost Guard</span>
          <span className="text-[10px] text-[rgb(113_113_122)]">Track spending across your infrastructure</span>
        </div>
        <span className="text-xs px-2.5 py-1 rounded-md bg-amber-500/10 text-amber-400 font-medium">1 alert active</span>
      </div>

      <div className="space-y-3">
        {[
          { service: 'Vercel', usage: 87, budget: '$120', spent: '$104.40', status: 'warning' },
          { service: 'Supabase', usage: 42, budget: '$50', spent: '$21.00', status: 'ok' },
          { service: 'GitHub Actions', usage: 63, budget: '2000 min', spent: '1260 min', status: 'ok' },
        ].map((item) => (
          <div key={item.service} className="rounded-xl border border-[rgb(45_45_51)] bg-[rgb(17_17_21)] p-4">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <div className={`h-2 w-2 rounded-full ${item.status === 'warning' ? 'bg-amber-400' : 'bg-[rgb(16_185_129)]'}`} />
                <span className="text-sm font-medium text-[rgb(250_250_252)]">{item.service}</span>
              </div>
              <span className={`text-lg font-bold ${item.status === 'warning' ? 'text-amber-400' : 'text-[rgb(16_185_129)]'}`}>{item.usage}%</span>
            </div>
            <div className="h-2 rounded-full bg-[rgb(26_26_31)] overflow-hidden mb-2">
              <div
                className={`h-full rounded-full ${item.status === 'warning' ? 'bg-amber-400' : 'bg-[rgb(16_185_129)]'}`}
                style={{ width: `${item.usage}%` }}
              />
            </div>
            <div className="flex justify-between text-xs text-[rgb(113_113_122)]">
              <span>{item.spent} used</span>
              <span>Budget: {item.budget}/mo</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
