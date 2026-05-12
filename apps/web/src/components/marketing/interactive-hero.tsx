'use client';

import { useRef, useState, useCallback } from 'react';
import { motion, AnimatePresence, useMotionValue } from 'framer-motion';
import {
  LayoutDashboard,
  Shield,
  Zap,
  TrendingUp,
  Rocket,
  ShieldCheck,
  ScrollText,
  Settings,
  GitPullRequest,
  Bell,
  Terminal,
  Minimize2,
  Maximize2,
  DollarSign,
  CheckCircle,
  AlertTriangle,
  FolderGit2,
  ChevronDown,
  PanelRightOpen,
  PanelRightClose,
} from 'lucide-react';

/* ============================== DASHBOARD VIEWS ============================== */

type Tab = 'dashboard' | 'rules' | 'policies' | 'cost-guard';

const sidebarItems: { id: Tab | string; label: string; icon: React.ReactNode; section?: string; badge?: { count: number; color: string } }[] = [
  { id: 'dashboard', label: 'Home', icon: <LayoutDashboard className="h-4 w-4" /> },
  { id: 'pr-health', label: 'PR Health', icon: <ShieldCheck className="h-4 w-4" />, section: 'Protection' },
  { id: 'cost-guard', label: 'Cost Guard', icon: <TrendingUp className="h-4 w-4" /> },
  { id: 'deploy-safety', label: 'Deploy Safety', icon: <Rocket className="h-4 w-4" /> },
  { id: 'policies', label: 'Policies', icon: <Shield className="h-4 w-4" />, section: 'Enforcement', badge: { count: 2, color: 'bg-amber-500' } },
  { id: 'rules', label: 'All Rules', icon: <Zap className="h-4 w-4" />, section: 'Tools', badge: { count: 1, color: 'bg-red-500' } },
  { id: 'activity', label: 'Activity', icon: <ScrollText className="h-4 w-4" /> },
  { id: 'settings', label: 'Settings', icon: <Settings className="h-4 w-4" />, section: 'Settings' },
];

const clickableTabs: Tab[] = ['dashboard', 'rules', 'policies', 'cost-guard'];

function DashboardView() {
  return (
    <div className="p-5 space-y-4">
      {/* Heartbeat strip */}
      <div className="h-8 rounded-lg border border-[rgb(45_45_51/0.5)] bg-[rgb(17_17_21/0.5)] flex items-center px-3 gap-2">
        <div className="h-1.5 w-1.5 rounded-full bg-[rgb(16_185_129)] animate-pulse" />
        <span className="text-[10px] text-[rgb(113_113_122)]">Last event: cost-guard triggered</span>
        <span className="text-[10px] text-[rgb(45_45_51)] mx-1">|</span>
        <span className="text-[10px] text-[rgb(113_113_122)]">2m ago</span>
        <div className="flex-1" />
        {/* Mini timeline dots */}
        <div className="flex gap-1 items-center">
          {[true, true, true, false, true, true, true, true].map((ok, i) => (
            <div key={i} className={`h-1.5 w-3 rounded-sm ${ok ? 'bg-[rgb(16_185_129/0.4)]' : 'bg-amber-400/40'}`} />
          ))}
        </div>
      </div>

      {/* Bento: Score (8col) + Stats (4col) */}
      <div className="grid grid-cols-12 gap-3">
        {/* Protection Score */}
        <div className="col-span-8 rounded-xl border border-[rgb(45_45_51)] bg-[rgb(17_17_21)] p-5">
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

        {/* Quick Stats */}
        <div className="col-span-4 rounded-xl border border-[rgb(45_45_51)] bg-[rgb(17_17_21)] p-4 flex flex-col justify-between">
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
              {i < 3 && <div className="h-px bg-[rgb(45_45_51/0.4)] my-2" />}
            </div>
          ))}
        </div>
      </div>

      {/* Protection Zone Cards (3 across) */}
      <div className="grid grid-cols-3 gap-3">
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

      {/* Activity + Pending (8/4 split) */}
      <div className="grid grid-cols-12 gap-3">
        <div className="col-span-8 rounded-xl border border-[rgb(45_45_51)] bg-[rgb(17_17_21)] p-4">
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
        <div className="col-span-4 rounded-xl border border-[rgb(45_45_51)] bg-[rgb(17_17_21)] p-4">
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

function RulesView() {
  return (
    <div className="p-5 space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <span className="text-sm font-medium text-[rgb(250_250_252)] block">Your rules</span>
          <span className="text-[10px] text-[rgb(113_113_122)]">6 rules configured · 2 from PR Health</span>
        </div>
        <div className="h-7 px-3 rounded-md bg-[rgb(16_185_129/0.1)] border border-[rgb(16_185_129/0.2)] flex items-center">
          <span className="text-xs text-[rgb(16_185_129)] font-medium">+ New Rule</span>
        </div>
      </div>

      {/* Stats row */}
      <div className="flex gap-4 text-[10px]">
        <span className="text-[rgb(161_161_170)]">Total: <span className="text-[rgb(250_250_252)] font-medium">6</span></span>
        <span className="text-red-400">Failing: <span className="font-medium">1</span></span>
        <span className="text-[rgb(113_113_122)]">Last run: <span className="text-[rgb(161_161_170)]">2m ago</span></span>
      </div>

      {/* Search + filter */}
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

      {/* Table */}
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
            <span className="text-xs font-mono font-medium text-[rgb(250_250_252)] flex-1">{rule.name}</span>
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

function PoliciesView() {
  return (
    <div className="p-5 space-y-4">
      {/* Header */}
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

      {/* Metrics cards */}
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

      {/* Filter tabs */}
      <div className="flex gap-3 border-b border-[rgb(45_45_51/0.5)] pb-2">
        {[{ label: 'All', count: 5, active: true }, { label: 'Attention', count: 2, active: false }, { label: 'Active', count: 5, active: false }].map((tab) => (
          <span key={tab.label} className={`text-xs ${tab.active ? 'text-[rgb(16_185_129)] font-medium' : 'text-[rgb(113_113_122)]'}`}>
            {tab.label} <span className="text-[10px]">({tab.count})</span>
          </span>
        ))}
      </div>

      {/* Policy list */}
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
            {/* Pass rate bar */}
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

function CostGuardView() {
  return (
    <div className="p-5 space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <span className="text-sm font-medium text-[rgb(250_250_252)] block">Cost Guard</span>
          <span className="text-[10px] text-[rgb(113_113_122)]">Track spending across your infrastructure</span>
        </div>
        <span className="text-xs px-2.5 py-1 rounded-md bg-amber-500/10 text-amber-400 font-medium">1 alert active</span>
      </div>

      {/* Service cards */}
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

/* ============================== MAIN WINDOW ============================== */

function MainWindow({ activeTab, onTabChange }: { activeTab: Tab; onTabChange: (t: Tab) => void }) {
  return (
    <div className="absolute top-[4%] left-[3%] right-[3%] bottom-[4%] rounded-xl border border-[rgb(45_45_51)] bg-[rgb(8_8_12)] overflow-hidden shadow-2xl shadow-black/60 flex z-10">
      {/* Sidebar */}
      <div className="w-[160px] shrink-0 border-r border-[rgb(45_45_51)] flex flex-col bg-[rgb(8_8_12)]">
        {/* Logo + switcher */}
        <div className="h-11 flex items-center gap-2 px-3 border-b border-[rgb(45_45_51)]">
          <div className="h-5 w-5 rounded-md bg-[rgb(16_185_129/0.15)] flex items-center justify-center">
            <span className="text-[10px] font-bold text-[rgb(16_185_129)]">T</span>
          </div>
          <span className="text-xs font-semibold text-[rgb(250_250_252)] flex-1">TinyOps</span>
          <svg className="h-3 w-3 text-[rgb(113_113_122)]" viewBox="0 0 12 12" fill="none"><path d="M3 5L6 8L9 5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
        </div>

        {/* Nav */}
        <div className="flex-1 overflow-y-auto py-2 px-2 space-y-0.5">
          {sidebarItems.map((item, i) => {
            const isActive = activeTab === item.id;
            const isClickable = clickableTabs.includes(item.id as Tab);
            const showSection = item.section && (i === 0 || sidebarItems[i - 1]?.section !== item.section);

            return (
              <div key={item.id}>
                {showSection && (
                  <div className="text-[10px] font-semibold text-[rgb(113_113_122)] uppercase tracking-wider px-2 pt-4 pb-1">
                    {item.section}
                  </div>
                )}
                <button
                  onClick={() => isClickable && onTabChange(item.id as Tab)}
                  className={`relative w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs transition-colors ${
                    isActive
                      ? 'bg-[rgb(17_17_21)] text-[rgb(250_250_252)] font-medium'
                      : isClickable
                        ? 'text-[rgb(113_113_122)] hover:text-[rgb(161_161_170)] hover:bg-[rgb(17_17_21)]'
                        : 'text-[rgb(113_113_122)]'
                  } ${isClickable ? 'cursor-pointer' : 'cursor-default'}`}
                >
                  {isActive && (
                    <div className="absolute left-0 top-2 bottom-2 w-[3px] rounded-full bg-[rgb(16_185_129)]" />
                  )}
                  <span className={isActive ? 'text-[rgb(16_185_129)]' : ''}>{item.icon}</span>
                  <span className="flex-1 text-left">{item.label}</span>
                  {item.badge && (
                    <span className={`h-4 min-w-[16px] px-1 rounded-full ${item.badge.color} text-[10px] text-white font-bold flex items-center justify-center`}>
                      {item.badge.count}
                    </span>
                  )}
                </button>
              </div>
            );
          })}
        </div>

        {/* User */}
        <div className="border-t border-[rgb(45_45_51)] p-3">
          <div className="flex items-center gap-2">
            <div className="h-7 w-7 rounded-full bg-[rgb(16_185_129/0.2)] flex items-center justify-center">
              <span className="text-xs font-semibold text-[rgb(16_185_129)]">E</span>
            </div>
            <div>
              <div className="text-xs font-medium text-[rgb(250_250_252)]">Emmanuel</div>
              <div className="text-[10px] text-[rgb(113_113_122)]">Pro plan</div>
            </div>
          </div>
        </div>
      </div>

      {/* Content area */}
      <div className="flex-1 overflow-hidden flex flex-col">
        {/* Top bar */}
        <div className="h-11 flex items-center justify-between px-4 border-b border-[rgb(45_45_51)] shrink-0">
          {/* Repo switcher */}
          <div className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 border border-[rgb(16_185_129/0.2)] bg-[rgb(16_185_129/0.05)]">
            <FolderGit2 className="h-3.5 w-3.5 text-[rgb(113_113_122)]" />
            <span className="text-xs">
              <span className="text-[rgb(113_113_122)]">okekejr/</span>
              <span className="text-[rgb(250_250_252)] font-medium">tinyops</span>
            </span>
            <ChevronDown className="h-3 w-3 text-[rgb(113_113_122)]" />
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5 h-6 px-2.5 rounded-md bg-[rgb(17_17_21)] border border-[rgb(45_45_51)] text-[rgb(113_113_122)]">
              <svg className="h-3 w-3" viewBox="0 0 12 12" fill="none"><circle cx="5" cy="5" r="3.5" stroke="currentColor" strokeWidth="1.2" /><path d="M8 8L10.5 10.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" /></svg>
              <span className="text-[10px]">Search...</span>
              <span className="text-[9px] ml-2 px-1 py-0.5 rounded bg-[rgb(26_26_31)] text-[rgb(113_113_122)] font-mono">/</span>
            </div>
            <div className="flex gap-0.5 bg-[rgb(17_17_21)] rounded-md border border-[rgb(45_45_51)] p-0.5">
              {['24h', '7d', '30d'].map((p, i) => (
                <div key={p} className={`h-5 px-2 rounded text-[10px] flex items-center ${i === 1 ? 'bg-[rgb(16_185_129/0.1)] text-[rgb(16_185_129)] font-medium' : 'text-[rgb(113_113_122)]'}`}>
                  {p}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Tab content */}
        <div className="flex-1 overflow-y-auto">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
            >
              {activeTab === 'dashboard' && <DashboardView />}
              {activeTab === 'rules' && <RulesView />}
              {activeTab === 'policies' && <PoliciesView />}
              {activeTab === 'cost-guard' && <CostGuardView />}
            </motion.div>
          </AnimatePresence>
        </div>

        {/* Bottom status bar */}
        <div className="h-7 flex items-center justify-between px-4 border-t border-[rgb(45_45_51)] shrink-0 bg-[rgb(8_8_12)]">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5">
              <div className="h-1.5 w-1.5 rounded-full bg-[rgb(16_185_129)]" />
              <span className="text-[10px] text-[rgb(113_113_122)]">All systems operational</span>
            </div>
            <span className="text-[10px] text-[rgb(45_45_51)]">|</span>
            <span className="text-[10px] text-[rgb(113_113_122)]">PR #142 — Checks</span>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-[10px] text-[rgb(113_113_122)]">Execution Log</span>
            <span className="text-[10px] text-[rgb(113_113_122)] font-mono">10:42 ● rule triggered</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============================== FLOATING CARDS ============================== */

interface FloatingCard {
  id: string;
  title: string;
  icon: React.ReactNode;
  content: React.ReactNode;
  position: { top?: string; bottom?: string; left?: string; right?: string };
  width: number;
}

const floatingCards: FloatingCard[] = [
  {
    id: 'yaml',
    title: 'cost-guard.yaml',
    icon: <Terminal className="h-3.5 w-3.5" />,
    position: { top: '3%', left: '2%' },
    width: 240,
    content: (
      <pre className="p-3.5 text-xs font-mono leading-relaxed">
        <span className="text-[rgb(16_185_129)]">name</span><span className="text-[rgb(113_113_122)]">: cost-guard</span>{'\n'}
        <span className="text-[rgb(16_185_129)]">trigger</span><span className="text-[rgb(113_113_122)]">:</span>{'\n'}
        {'  '}<span className="text-[rgb(161_161_170)]">type: schedule</span>{'\n'}
        {'  '}<span className="text-[rgb(161_161_170)]">cron: &quot;0 9 * * *&quot;</span>{'\n'}
        <span className="text-[rgb(16_185_129)]">condition</span><span className="text-[rgb(113_113_122)]">:</span>{'\n'}
        {'  '}<span className="text-[rgb(161_161_170)]">provider: vercel</span>{'\n'}
        {'  '}<span className="text-[rgb(161_161_170)]">metric: spend</span>{'\n'}
        {'  '}<span className="text-amber-400">threshold: &gt; 85%</span>{'\n'}
        <span className="text-[rgb(16_185_129)]">actions</span><span className="text-[rgb(113_113_122)]">:</span>{'\n'}
        {'  '}<span className="text-[rgb(161_161_170)]">- notify: slack/#ops</span>{'\n'}
        {'  '}<span className="text-[rgb(161_161_170)]">- label: cost-warning</span>
      </pre>
    ),
  },
  {
    id: 'notification',
    title: '#ops-alerts',
    icon: <Bell className="h-3.5 w-3.5" />,
    position: { top: '3%', right: '2%' },
    width: 260,
    content: (
      <div className="p-3.5 space-y-2.5">
        <div className="flex items-center gap-2.5">
          <div className="h-7 w-7 rounded-lg bg-amber-500/15 flex items-center justify-center">
            <DollarSign className="h-4 w-4 text-amber-400" />
          </div>
          <div>
            <span className="text-sm font-semibold text-[rgb(250_250_252)] block">Cost Guard Alert</span>
            <span className="text-[10px] text-[rgb(113_113_122)]">via TinyOps Bot</span>
          </div>
        </div>
        <p className="text-xs text-[rgb(161_161_170)] leading-relaxed">
          Vercel monthly spend at <span className="text-amber-400 font-bold">87%</span> of budget ($104 / $120).
          Projected overage: <span className="text-amber-400 font-semibold">$24.50</span> by end of cycle.
        </p>
        <div className="flex items-center justify-between pt-1 border-t border-[rgb(45_45_51/0.5)]">
          <span className="text-[10px] text-[rgb(113_113_122)]">2 minutes ago</span>
          <span className="text-[10px] text-[rgb(16_185_129)] font-medium">View in dashboard →</span>
        </div>
      </div>
    ),
  },
  {
    id: 'pr',
    title: 'PR #142 — Checks',
    icon: <GitPullRequest className="h-3.5 w-3.5" />,
    position: { bottom: '3%', left: '2%' },
    width: 260,
    content: (
      <div className="p-3.5 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold text-[rgb(250_250_252)]">fix: heartbeat timeout</span>
          <span className="text-xs px-2 py-0.5 rounded-md bg-[rgb(16_185_129/0.1)] text-[rgb(16_185_129)] font-medium">passing</span>
        </div>
        <div className="space-y-1.5">
          {[
            { check: 'Type check', status: 'pass' },
            { check: 'Unit tests (48 passed)', status: 'pass' },
            { check: 'Lint & format', status: 'pass' },
            { check: 'Policy: 2 approvals', status: 'pass' },
          ].map((c) => (
            <div key={c.check} className="flex items-center gap-2">
              <CheckCircle className="h-3 w-3 text-[rgb(16_185_129)]" />
              <span className="text-xs text-[rgb(161_161_170)]">{c.check}</span>
            </div>
          ))}
        </div>
        <div className="flex gap-4 text-xs text-[rgb(113_113_122)] pt-2 border-t border-[rgb(45_45_51/0.5)]">
          <span>+48 -12 lines</span>
          <span>3 files</span>
          <span>2 approvals</span>
        </div>
      </div>
    ),
  },
  {
    id: 'execution',
    title: 'Execution Log',
    icon: <Terminal className="h-3.5 w-3.5" />,
    position: { bottom: '3%', right: '2%' },
    width: 240,
    content: (
      <div className="p-3.5 space-y-1.5 font-mono">
        <div className="flex gap-2 text-xs">
          <span className="text-[rgb(113_113_122)]">10:42:01</span>
          <span className="text-[rgb(16_185_129)]">● rule triggered</span>
        </div>
        <div className="flex gap-2 text-xs">
          <span className="text-[rgb(113_113_122)]">10:42:01</span>
          <span className="text-[rgb(161_161_170)]">{'  '}evaluating: cost &gt; 85%</span>
        </div>
        <div className="flex gap-2 text-xs">
          <span className="text-[rgb(113_113_122)]">10:42:02</span>
          <span className="text-[rgb(161_161_170)]">{'  '}condition: <span className="text-amber-400">true</span> (87%)</span>
        </div>
        <div className="flex gap-2 text-xs">
          <span className="text-[rgb(113_113_122)]">10:42:02</span>
          <span className="text-[rgb(161_161_170)]">{'  '}→ notify slack/#ops</span>
        </div>
        <div className="flex gap-2 text-xs">
          <span className="text-[rgb(113_113_122)]">10:42:02</span>
          <span className="text-[rgb(161_161_170)]">{'  '}→ label cost-warning</span>
        </div>
        <div className="flex gap-2 text-xs">
          <span className="text-[rgb(113_113_122)]">10:42:02</span>
          <span className="text-[rgb(16_185_129)]">● completed (210ms)</span>
        </div>
      </div>
    ),
  },
];

function FloatingWindow({
  card,
  constraintsRef,
  onFocus,
  zIndex,
  onHover,
}: {
  card: FloatingCard;
  constraintsRef: React.RefObject<HTMLDivElement | null>;
  onFocus: () => void;
  zIndex: number;
  onHover: (hovering: boolean) => void;
}) {
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const [isExpanded, setIsExpanded] = useState(true);
  const [isVisible, setIsVisible] = useState(true);

  if (!isVisible) return null;

  return (
    <motion.div
      drag
      dragConstraints={constraintsRef}
      dragMomentum={false}
      dragElastic={0.05}
      onPointerDown={onFocus}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      style={{ x, y, zIndex, width: card.width, ...card.position }}
      initial={{ opacity: 0, scale: 0.92 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.92, transition: { duration: 0.2 } }}
      transition={{ duration: 0.5, delay: 0.8 + Math.random() * 0.3, ease: [0.16, 1, 0.3, 1] }}
      className="absolute rounded-xl border border-[rgb(45_45_51)] bg-[rgb(8_8_12)/0.95] backdrop-blur-xl shadow-xl shadow-black/40 cursor-grab active:cursor-grabbing select-none"
    >
      {/* Title bar */}
      <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-[rgb(45_45_51/0.6)]">
        <div className="flex gap-1.5">
          <button
            onClick={(e) => { e.stopPropagation(); setIsVisible(false); }}
            className="h-3 w-3 rounded-full bg-[rgb(113_113_122/0.3)] hover:bg-red-400 transition-colors"
          />
          <div className="h-3 w-3 rounded-full bg-[rgb(113_113_122/0.3)]" />
          <button
            onClick={(e) => { e.stopPropagation(); setIsExpanded(!isExpanded); }}
            className="h-3 w-3 rounded-full bg-[rgb(113_113_122/0.3)] hover:bg-[rgb(16_185_129)] transition-colors"
          />
        </div>
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <span className="text-[rgb(113_113_122)]">{card.icon}</span>
          <span className="text-xs font-medium text-[rgb(161_161_170)] truncate">{card.title}</span>
        </div>
        <button
          onClick={(e) => { e.stopPropagation(); setIsExpanded(!isExpanded); }}
          className="text-[rgb(113_113_122/0.5)] hover:text-[rgb(161_161_170)] transition-colors"
        >
          {isExpanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
        </button>
      </div>
      <AnimatePresence>
        {isExpanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            {card.content}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

/* ============================== MAIN EXPORT ============================== */

export function InteractiveHero() {
  const containerRef = useRef<HTMLDivElement>(null);
  const [activeTab, setActiveTab] = useState<Tab>('dashboard');
  const [zOrder, setZOrder] = useState<string[]>(floatingCards.map((c) => c.id));
  const [cursorPos, setCursorPos] = useState({ x: 0, y: 0 });
  const [isHovering, setIsHovering] = useState(false);
  const [isOverCard, setIsOverCard] = useState(false);
  const [showCards, setShowCards] = useState(true);
  const [hasEnteredView, setHasEnteredView] = useState(false);

  const bringToFront = useCallback((id: string) => {
    setZOrder((prev) => [...prev.filter((cid) => cid !== id), id]);
  }, []);

  const handleMouseMove = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setCursorPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
  }, []);

  return (
    <motion.div
      className="relative w-full -mx-6 px-8 box-border"
      style={{ width: 'calc(100% + 3rem)' }}
      initial={{ scale: 0.9 }}
      whileInView={{ scale: 1 }}
      viewport={{ once: true, margin: '-100px' }}
      transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
      onViewportEnter={() => setHasEnteredView(true)}
    >
      <div
        ref={containerRef}
        onMouseMove={handleMouseMove}
        onMouseEnter={() => setIsHovering(true)}
        onMouseLeave={() => setIsHovering(false)}
        className="relative w-full aspect-[16/10] rounded-2xl overflow-hidden bg-gradient-to-b from-[rgb(20_20_25)] to-[rgb(10_10_14)] border border-[rgb(58_58_65/0.5)] shadow-[0_20px_60px_-10px_rgba(0,0,0,0.7),0_0_0_1px_rgba(255,255,255,0.03)_inset] cursor-none"
      >
        {/* Toggle bar */}
        <div className="absolute top-3 right-3 z-30">
          <button
            onClick={() => setShowCards(!showCards)}
            className="flex items-center gap-2 rounded-lg px-3 py-1.5 border border-[rgb(45_45_51)] bg-[rgb(8_8_12/0.9)] backdrop-blur-sm hover:border-[rgb(16_185_129/0.3)] transition-colors cursor-pointer"
          >
            {showCards ? (
              <PanelRightClose className="h-3.5 w-3.5 text-[rgb(16_185_129)]" />
            ) : (
              <PanelRightOpen className="h-3.5 w-3.5 text-[rgb(113_113_122)]" />
            )}
            <span className="text-[11px] font-medium text-[rgb(161_161_170)]">
              {showCards ? 'Hide panels' : 'Show panels'}
            </span>
          </button>
        </div>

        {/* Main dashboard window */}
        <MainWindow activeTab={activeTab} onTabChange={setActiveTab} />

        {/* Floating cards at corners */}
        <AnimatePresence>
          {showCards && floatingCards.map((card) => (
            <FloatingWindow
              key={card.id}
              card={card}
              constraintsRef={containerRef}
              onFocus={() => bringToFront(card.id)}
              zIndex={zOrder.indexOf(card.id) + 20}
              onHover={setIsOverCard}
            />
          ))}
        </AnimatePresence>

        {/* Custom cursor — only show when NOT over a floating card */}
        {isHovering && !isOverCard && (
          <div
            className="absolute pointer-events-none z-50"
            style={{ left: cursorPos.x, top: cursorPos.y, transform: 'translate(0, 0)' }}
          >
            <div className="flex items-start gap-0.5">
              <svg width="14" height="18" viewBox="0 0 14 18" fill="none" className="drop-shadow-md">
                <path d="M1 1L1 15.5L4.5 12L7.5 17L9.5 16L6.5 11L11 11L1 1Z" fill="rgb(16,185,129)" stroke="rgb(8,8,12)" strokeWidth="1.2" />
              </svg>
              <span className="text-[11px] font-medium text-[rgb(16_185_129)] bg-[rgb(8_8_12)] rounded-md px-1.5 py-0.5 border border-[rgb(16_185_129/0.3)] mt-3">
                You
              </span>
            </div>
          </div>
        )}
      </div>
    </motion.div>
  );
}
