'use client';

import { TrendingUp, CheckCircle, AlertTriangle } from 'lucide-react';

export default function DashboardView() {
  return (
    <div className="p-3 md:p-5 space-y-3 md:space-y-4">
      {/* Heartbeat strip */}
      <div className="h-8 rounded-lg border border-[rgb(45_45_51/0.5)] bg-[rgb(17_17_21/0.5)] flex items-center px-3 gap-2">
        <div className="h-1.5 w-1.5 rounded-full bg-[rgb(16_185_129)] animate-pulse" />
        <span className="text-[10px] text-[rgb(113_113_122)]">Last event: cost-guard triggered</span>
        <span className="text-[10px] text-[rgb(45_45_51)] mx-1 hidden sm:inline">|</span>
        <span className="text-[10px] text-[rgb(113_113_122)] hidden sm:inline">2m ago</span>
        <div className="flex-1" />
        <div className="flex gap-1 items-center">
          {[true, true, true, false, true, true, true, true].map((ok, i) => (
            <div key={i} className={`h-1.5 w-3 rounded-sm ${ok ? 'bg-[rgb(16_185_129/0.4)]' : 'bg-amber-400/40'}`} />
          ))}
        </div>
      </div>

      {/* Bento: Score (8col) + Stats (4col) */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
        <div className="md:col-span-8 rounded-xl border border-[rgb(45_45_51)] bg-[rgb(17_17_21)] p-4 md:p-5">
          <div className="flex items-start justify-between mb-4">
            <div>
              <span className="text-xs text-[rgb(113_113_122)] block mb-1">Protection Score</span>
              <div className="flex items-baseline gap-2">
                <span className="text-4xl font-bold text-[rgb(250_250_252)]">94</span>
                <span className="text-base text-[rgb(113_113_122)]">/100</span>
              </div>
            </div>
            <div className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-[rgb(16_185_129/0.08)]">
              <TrendingUp className="h-3 w-3 text-[rgb(16_185_129)]" />
              <span className="text-xs text-[rgb(16_185_129)] font-medium">+2</span>
            </div>
          </div>
          <div className="h-2 rounded-full bg-[rgb(26_26_31)] overflow-hidden mb-4">
            <div className="h-full w-[94%] rounded-full bg-gradient-to-r from-[rgb(16_185_129)] to-[rgb(52_211_153)]" />
          </div>
          <div className="flex gap-4">
            {['PR Health', 'Cost Guard', 'Deploy Safety'].map((z) => (
              <div key={z} className="flex items-center gap-1.5">
                <CheckCircle className="h-3 w-3 text-[rgb(16_185_129)]" />
                <span className="text-xs text-[rgb(161_161_170)]">{z}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="md:col-span-4 rounded-xl border border-[rgb(45_45_51)] bg-[rgb(17_17_21)] p-4 grid grid-cols-2 gap-3 md:grid-cols-1 md:gap-0 md:flex md:flex-col md:justify-between">
          {[
            { label: 'Checks today', value: '127', trend: '+12' },
            { label: 'Issues caught', value: '3', trend: null },
            { label: 'Success rate', value: '98.4%', trend: '+0.2%' },
            { label: 'Active packs', value: '3/3', trend: null },
          ].map((stat, i) => (
            <div key={stat.label}>
              <div className="flex items-center justify-between">
                <span className="text-[10px] text-[rgb(113_113_122)]">{stat.label}</span>
                {stat.trend && <span className="text-[10px] text-[rgb(16_185_129)]">{stat.trend}</span>}
              </div>
              <span className="text-sm font-semibold text-[rgb(250_250_252)]">{stat.value}</span>
              {i < 3 && <div className="h-px bg-[rgb(45_45_51/0.4)] my-2 hidden md:block" />}
            </div>
          ))}
        </div>
      </div>

      {/* Protection Zone Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {[
          { name: 'PR Health', health: 'healthy', rules: 4, last: '2m ago', checks: 42 },
          { name: 'Cost Guard', health: 'attention', rules: 3, last: '5m ago', checks: 18 },
          { name: 'Deploy Safety', health: 'healthy', rules: 5, last: '12m ago', checks: 67 },
        ].map((zone) => (
          <div key={zone.name} className={`rounded-xl border p-3.5 ${
            zone.health === 'healthy'
              ? 'border-[rgb(16_185_129/0.2)] bg-[rgb(16_185_129/0.03)]'
              : 'border-amber-400/20 bg-amber-400/[0.03]'
          }`}>
            <div className="flex items-center justify-between mb-2.5">
              <div className="flex items-center gap-2">
                {zone.health === 'healthy'
                  ? <CheckCircle className="h-3.5 w-3.5 text-[rgb(16_185_129)]" />
                  : <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                }
                <span className="text-xs font-medium text-[rgb(250_250_252)]">{zone.name}</span>
              </div>
              <span className={`text-[10px] font-medium ${zone.health === 'healthy' ? 'text-[rgb(16_185_129)]' : 'text-amber-400'}`}>
                {zone.health}
              </span>
            </div>
            <div className="flex items-center justify-between text-[10px] text-[rgb(113_113_122)]">
              <span>{zone.rules} rules · {zone.checks} checks</span>
              <span>{zone.last}</span>
            </div>
          </div>
        ))}
      </div>

      {/* Activity + Pending */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
        <div className="md:col-span-8 rounded-xl border border-[rgb(45_45_51)] bg-[rgb(17_17_21)] p-4">
          <span className="text-xs font-medium text-[rgb(161_161_170)] block mb-3">Team Activity</span>
          <div className="space-y-2.5">
            {[
              { action: 'cost-guard triggered → notify #ops', time: '2m', ok: true },
              { action: 'pr-health: all checks passed on PR #142', time: '5m', ok: true },
              { action: 'deploy-safety blocked off-hours deploy', time: '12m', ok: false },
              { action: 'coverage-gate: 78% below threshold', time: '18m', ok: false },
            ].map((item) => (
              <div key={item.action} className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className={`h-2 w-2 rounded-full ${item.ok ? 'bg-[rgb(16_185_129)]' : 'bg-amber-400'}`} />
                  <span className="text-xs text-[rgb(161_161_170)]">{item.action}</span>
                </div>
                <span className="text-[10px] text-[rgb(113_113_122)]">{item.time}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="md:col-span-4 rounded-xl border border-[rgb(45_45_51)] bg-[rgb(17_17_21)] p-4">
          <span className="text-xs font-medium text-[rgb(161_161_170)] block mb-3">Pending</span>
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <span className="h-4 min-w-[16px] px-1 rounded bg-amber-500 text-[9px] text-white font-bold flex items-center justify-center">4</span>
              <span className="text-xs text-[rgb(161_161_170)]">Approvals waiting</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="h-4 min-w-[16px] px-1 rounded bg-red-500 text-[9px] text-white font-bold flex items-center justify-center">1</span>
              <span className="text-xs text-[rgb(161_161_170)]">Failing rule</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="h-4 min-w-[16px] px-1 rounded bg-amber-500 text-[9px] text-white font-bold flex items-center justify-center">2</span>
              <span className="text-xs text-[rgb(161_161_170)]">Policies need attention</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
