'use client';

type Tab = 'dashboard' | 'rules' | 'policies' | 'cost-guard';

export function TabSkeletons({ tab }: { tab: Tab }) {
  return (
    <div className="p-5 space-y-4" aria-busy="true">
      {tab === 'dashboard' && <DashboardSkeleton />}
      {tab === 'rules' && <RulesSkeleton />}
      {tab === 'policies' && <PoliciesSkeleton />}
      {tab === 'cost-guard' && <CostGuardSkeleton />}
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <>
      <div className="h-8 rounded-lg skeleton-shimmer" />
      <div className="grid grid-cols-12 gap-3">
        <div className="col-span-8 h-36 rounded-xl skeleton-shimmer" />
        <div className="col-span-4 h-36 rounded-xl skeleton-shimmer" />
      </div>
      <div className="grid grid-cols-3 gap-3">
        {[0, 1, 2].map(i => (
          <div key={i} className="h-20 rounded-xl skeleton-shimmer" />
        ))}
      </div>
    </>
  );
}

function RulesSkeleton() {
  return (
    <>
      <div className="flex justify-between">
        <div className="h-5 w-32 rounded skeleton-shimmer" />
        <div className="h-7 w-24 rounded-md skeleton-shimmer" />
      </div>
      <div className="h-7 rounded-md skeleton-shimmer" />
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="h-12 rounded-lg skeleton-shimmer" />
      ))}
    </>
  );
}

function PoliciesSkeleton() {
  return (
    <>
      <div className="flex justify-between">
        <div className="h-5 w-24 rounded skeleton-shimmer" />
        <div className="h-7 w-28 rounded-md skeleton-shimmer" />
      </div>
      <div className="grid grid-cols-3 gap-3">
        {[0, 1, 2].map(i => (
          <div key={i} className="h-16 rounded-lg skeleton-shimmer" />
        ))}
      </div>
      {Array.from({ length: 5 }).map((_, i) => (
        <div key={i} className="h-12 rounded-lg skeleton-shimmer" />
      ))}
    </>
  );
}

function CostGuardSkeleton() {
  return (
    <>
      <div className="flex justify-between">
        <div className="h-5 w-28 rounded skeleton-shimmer" />
        <div className="h-6 w-24 rounded-md skeleton-shimmer" />
      </div>
      {Array.from({ length: 3 }).map((_, i) => (
        <div key={i} className="h-24 rounded-xl skeleton-shimmer" />
      ))}
    </>
  );
}
