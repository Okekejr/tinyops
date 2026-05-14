'use client';

import { useRef, useState, useCallback, useEffect } from 'react';
import dynamic from 'next/dynamic';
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
  FolderGit2,
  ChevronDown,
  PanelRightOpen,
  PanelRightClose,
} from 'lucide-react';
import { TabSkeletons } from './interactive-hero-views/tab-skeletons';

/* ============================== TYPES & CONFIG ============================== */

type Tab = 'dashboard' | 'rules' | 'policies' | 'cost-guard';

const sidebarItems: { id: Tab | string; label: string; icon: React.ReactNode; section?: string; badge?: { count: number; color: string } }[] = [
  { id: 'dashboard', label: 'Home', icon: <LayoutDashboard className="h-4 w-4" /> },
  { id: 'pr-health', label: 'PR Health', icon: <ShieldCheck className="h-4 w-4" />, section: 'Monitoring' },
  { id: 'cost-guard', label: 'Cost Guard', icon: <TrendingUp className="h-4 w-4" /> },
  { id: 'deploy-safety', label: 'Deploy Safety', icon: <Rocket className="h-4 w-4" /> },
  { id: 'policies', label: 'Policies', icon: <Shield className="h-4 w-4" />, section: 'Enforcement', badge: { count: 2, color: 'bg-amber-500' } },
  { id: 'rules', label: 'All Rules', icon: <Zap className="h-4 w-4" />, section: 'Tools', badge: { count: 1, color: 'bg-red-500' } },
  { id: 'activity', label: 'Activity', icon: <ScrollText className="h-4 w-4" /> },
  { id: 'settings', label: 'Settings', icon: <Settings className="h-4 w-4" />, section: 'Settings' },
];

const clickableTabs: Tab[] = ['dashboard', 'rules', 'policies', 'cost-guard'];

/* ============================== LAZY-LOADED VIEWS ============================== */

const DashboardView = dynamic(() => import('./interactive-hero-views/dashboard-view'), {
  loading: () => <TabSkeletons tab="dashboard" />,
});
const RulesView = dynamic(() => import('./interactive-hero-views/rules-view'), {
  loading: () => <TabSkeletons tab="rules" />,
});
const PoliciesView = dynamic(() => import('./interactive-hero-views/policies-view'), {
  loading: () => <TabSkeletons tab="policies" />,
});
const CostGuardView = dynamic(() => import('./interactive-hero-views/cost-guard-view'), {
  loading: () => <TabSkeletons tab="cost-guard" />,
});

const preloadView = (tab: Tab) => {
  switch (tab) {
    case 'dashboard': import('./interactive-hero-views/dashboard-view'); break;
    case 'rules': import('./interactive-hero-views/rules-view'); break;
    case 'policies': import('./interactive-hero-views/policies-view'); break;
    case 'cost-guard': import('./interactive-hero-views/cost-guard-view'); break;
  }
};

/* ============================== MAIN WINDOW ============================== */

function MainWindow({ activeTab, onTabChange }: { activeTab: Tab; onTabChange: (t: Tab) => void }) {
  return (
    <div className="absolute top-[4%] left-[3%] right-[3%] bottom-[4%] rounded-xl border border-[rgb(45_45_51)] bg-[rgb(8_8_12)] overflow-hidden shadow-2xl shadow-black/60 flex flex-col md:flex-row z-10">
      {/* Sidebar - hidden on mobile */}
      <div className="hidden md:flex w-[160px] shrink-0 border-r border-[rgb(45_45_51)] flex-col bg-[rgb(8_8_12)]">
        <div className="h-11 flex items-center gap-2 px-3 border-b border-[rgb(45_45_51)]">
          <div className="h-5 w-5 rounded-md bg-[rgb(16_185_129/0.15)] flex items-center justify-center">
            <span className="text-[10px] font-bold text-[rgb(16_185_129)]">T</span>
          </div>
          <span className="text-xs font-semibold text-[rgb(250_250_252)] flex-1">TinyOps</span>
          <svg className="h-3 w-3 text-[rgb(113_113_122)]" viewBox="0 0 12 12" fill="none"><path d="M3 5L6 8L9 5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
        </div>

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
                  onMouseEnter={() => isClickable && preloadView(item.id as Tab)}
                  onFocus={() => isClickable && preloadView(item.id as Tab)}
                  onClick={() => isClickable && onTabChange(item.id as Tab)}
                  className={`relative w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:ring-offset-1 focus-visible:ring-offset-[rgb(8_8_12)] ${
                    isActive
                      ? 'bg-[rgb(17_17_21)] text-[rgb(250_250_252)] font-medium'
                      : isClickable
                        ? 'text-[rgb(113_113_122)] hover:text-[rgb(161_161_170)] hover:bg-[rgb(17_17_21)]'
                        : 'text-[rgb(113_113_122)]'
                  } ${isClickable ? 'cursor-pointer' : 'cursor-default'}`}
                >
                  {isActive && (
                    <motion.div
                      layoutId="hero-tab-indicator"
                      className="absolute inset-0 rounded-lg bg-white/5"
                      transition={{ type: 'spring', stiffness: 400, damping: 30 }}
                    />
                  )}
                  <span className={`relative z-10 ${isActive ? 'text-[rgb(16_185_129)]' : ''}`}>{item.icon}</span>
                  <span className="relative z-10 flex-1 text-left">{item.label}</span>
                  {item.badge && (
                    <span className={`relative z-10 h-4 min-w-[16px] px-1 rounded-full ${item.badge.color} text-[10px] text-white font-bold flex items-center justify-center`}>
                      {item.badge.count}
                    </span>
                  )}
                </button>
              </div>
            );
          })}
        </div>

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

      {/* Mobile tab strip */}
      <div className="flex md:hidden items-center gap-1 px-2 py-2 border-b border-[rgb(45_45_51)] overflow-x-auto shrink-0 bg-[rgb(8_8_12)]">
        <div className="h-5 w-5 rounded-md bg-[rgb(16_185_129/0.15)] flex items-center justify-center shrink-0 mr-1">
          <span className="text-[10px] font-bold text-[rgb(16_185_129)]">T</span>
        </div>
        {clickableTabs.map((tab) => {
          const item = sidebarItems.find((s) => s.id === tab);
          if (!item) return null;
          const isActive = activeTab === tab;
          return (
            <button
              key={tab}
              onClick={() => onTabChange(tab)}
              className={`relative shrink-0 flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] transition-colors ${
                isActive
                  ? 'bg-[rgb(17_17_21)] text-[rgb(250_250_252)] font-medium'
                  : 'text-[rgb(113_113_122)]'
              }`}
            >
              <span className={isActive ? 'text-[rgb(16_185_129)]' : ''}>{item.icon}</span>
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* Content area */}
      <div className="flex-1 overflow-hidden flex flex-col min-h-0">
        <div className="h-11 hidden md:flex items-center justify-between px-4 border-b border-[rgb(45_45_51)] shrink-0">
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

        <div className="h-7 hidden md:flex items-center justify-between px-4 border-t border-[rgb(45_45_51)] shrink-0 bg-[rgb(8_8_12)]">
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

  useEffect(() => {
    if (window.innerWidth < 768) setShowCards(false);
  }, []);

  const bringToFront = useCallback((id: string) => {
    setZOrder((prev) => [...prev.filter((cid) => cid !== id), id]);
  }, []);

  const handleMouseMove = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setCursorPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
  }, []);

  return (
    <motion.div
      className="relative w-[calc(100%+3rem)] -mx-6 px-0 md:px-8 md:w-[calc(100%+3rem)] box-border"
      initial={{ scale: 0.9 }}
      whileInView={{ scale: 1 }}
      viewport={{ once: true, margin: '-100px' }}
      transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
    >
      <div
        ref={containerRef}
        onMouseMove={handleMouseMove}
        onMouseEnter={() => setIsHovering(true)}
        onMouseLeave={() => setIsHovering(false)}
        className="relative w-full aspect-[3/4] md:aspect-[16/10] rounded-none md:rounded-2xl overflow-hidden bg-gradient-to-b from-[rgb(20_20_25)] to-[rgb(10_10_14)] border-y md:border border-[rgb(58_58_65/0.5)] shadow-[0_20px_60px_-10px_rgba(0,0,0,0.7),0_0_0_1px_rgba(255,255,255,0.03)_inset] cursor-none"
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

        {/* Floating cards */}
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

        {/* Custom cursor */}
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
