# UX Review: Issue #412 - Operation States & Error Recovery UX

**Reviewer**: Claude (ux-strategist skill)  
**Date**: 2026-05-12  
**Issue**: #412 - Unbounded in-memory Sets block operations permanently on crash  
**Context**: PR Health scans and repo switches can get stuck indefinitely when backend Sets fail to clear after crashes, leaving users with permanent "already in progress" errors.

---

## Research & Inspiration

### Industry Patterns Analyzed

**1. Linear - Optimistic UI & Background Operations**
- **Pattern**: Immediate UI updates with background sync, transitioning from `isFullySynced` checks to `syncStatus === SyncStatus.PENDING`
- **Agent Activity Feed**: Real-time progress updates like "Searching for root AGENTS file... Thought for 5s"
- **State Transitions**: Clear progression (Todo → In Progress → Done) with timestamps ("just now", "2min ago")
- **Key Insight**: Render before complete — show partial data while operations continue in background

**2. GitLab CI/CD - Manual Control & Pipeline States**
- **States**: pending, running, passed, failed, canceled, skipped
- **Manual Intervention**: "Select Run (play) to execute that particular job" — explicit user control
- **Bulk Actions**: "Run all manual" for stage-level control
- **Recovery**: Pipeline details page allows users to "cancel a running pipeline, retry failed jobs, or delete a pipeline"
- **Key Insight**: Give users explicit control over stuck operations via manual retry/cancel

**3. Sentry - Issue State Taxonomy & Recovery**
- **States**: unresolved, for_review, regressed, archived, escalating
- **Regression Handling**: Previously resolved issues that resurface get explicit "regressed" state
- **Triage Workflow**: Clear state tabs organize issues by status with visual indicators (colored squares for error levels)
- **Key Insight**: Distinguish between new failures and regressions; make state transitions visible

**4. Nielsen Norman Group - Progress Indicator Research**
- **Determinate vs Indeterminate**:
  - Indeterminate (spinners): 2-10 seconds max
  - Determinate (progress bars): Required for >10 seconds
  - Beyond 10s without progress indicator: Users assume system is frozen
- **Timeout Handling**: Users tolerate waiting ~3× longer with dynamic feedback
- **Cancellation**: "Restore user agency" with stop/cancel options for long processes
- **Key Insight**: After 10 seconds, show determinate progress or users will assume failure

### Current TinyOps Patterns (Analysis)

**Existing Strong Patterns:**
1. **repo-switch-confirm.tsx** (lines 369-385):
   - Stall detection after 15s with "Taking longer than expected" message
   - "Keep waiting" button to reset stall timer (manual acknowledgment)
   - "Continue in background" option during scanning phase
   - Progressive phase visualization with check marks

2. **degraded-timeline.tsx** (lines 53-101):
   - Visual distinction between "degraded" (amber) vs "stalled" (red) states
   - Auto-recovery attempt counter: "3 attempts failed (0 remaining)"
   - Manual retry with cooldown: "Try again in 60s"
   - External documentation link: "What you can try"

3. **use-pr-scan-polling.ts** (lines 129-131):
   - Stall detection: No progress for 15s → `setStalled(true)`
   - Hard timeout: 90s for analyzing, 45s for other phases
   - Graceful degradation: "Scan is taking longer than expected. Results will appear on your dashboard when ready."

**Gaps Identified:**
1. No "force cancel" for truly stuck operations
2. No auto-recovery notification pattern ("we unstuck this for you")
3. No visual distinction between "user-initiated timeout" vs "server-side TTL expiration"
4. No proactive "this operation expired, retry now?" prompt

---

## Overall Assessment

**Strengths:**
- TinyOps already has sophisticated stall detection (15s threshold)
- Strong visual state progression (phase steps with checkmarks)
- "Continue in background" pattern preserves user flow
- Degraded state recovery UI is well-designed (amber → red escalation)

**Opportunity:**
The backend fix (TTL-based maps replacing unbounded Sets) creates a UX opportunity to make stuck operation recovery feel **intelligent and trustworthy** rather than a backend workaround. Dev tool users appreciate transparency — this is a chance to build trust by communicating what happened and how the system recovered.

---

## Critical Issues

### 1. No User-Facing TTL Communication
**Severity**: High  
**Impact**: Users don't understand why an operation suddenly became available again after being stuck

**Problem:**
When the backend TTL (10 minutes) expires and clears a stuck operation, users currently have no way to know:
- That their previous operation was abandoned
- Why it became stuck
- That they can now safely retry

**Current State:**
```tsx
// use-pr-scan-polling.ts:107-110
if (notFoundCountRef.current >= 3) {
  setRunning(false);
  setError('No active scan. Start a new scan to check your repositories.');
  return;
}
```

**Issue**: This fires after 3 polling misses (~6 seconds), but doesn't distinguish between:
- "You never started a scan" (not_found is normal)
- "Your scan was stuck and the server TTL cleared it" (recovery event)

**Recommendation**: Add a `wasAbandoned` flag to status responses so UI can show:
> "Your previous scan timed out after 10 minutes. You can start a new scan now."

---

### 2. No Manual "Force Cancel" for Stuck Operations
**Severity**: High  
**Impact**: Users must wait 10 minutes for TTL expiration or contact support

**Problem:**
If a user triggers a scan, closes their laptop for 5 minutes, then returns to a stalled operation, they have no recourse except:
1. Wait 5 more minutes for TTL (10 min total)
2. Refresh the page and hope polling picks up status
3. Contact support

**Current State:**
```tsx
// repo-switch-confirm.tsx:390-392
{serverPhase === 'validating' ? (
  <Button size="sm" variant="ghost" onClick={handleClose}>Cancel</Button>
```

Only allows cancel during `validating` phase (pre-mutation). Once deactivating/activating/scanning starts, no cancel option.

**Recommendation**: Add server endpoint `/api/pr-health/force-cancel` that:
- Clears the operation from Sets/Redis immediately
- Returns current state (partial results if available)
- Logs the force-cancel event for debugging

**UI Pattern:**
```tsx
{stalled && serverPhase !== 'validating' && (
  <Button size="sm" variant="destructive" onClick={handleForceCancel}>
    <XCircle className="w-3 h-3 mr-1.5" />
    Stop and clear
  </Button>
)}
```

Show this after stall threshold (15s) with warning:
> "This will stop the operation. You may need to manually verify your monitoring status."

---

### 3. Ambiguous "Already in Progress" Error
**Severity**: High  
**Impact**: Users don't know if their operation is actually running or stuck

**Problem:**
When a user triggers a scan while one is already running:
```tsx
// pr-health.service.ts:347-349
if (this.scanInProgress.has(orgId)) {
  return { scanId: orgId, status: 'running' };
}
```

This returns `status: 'running'` for **both**:
1. Active scan that started 5 seconds ago (legitimate)
2. Stuck scan from 3 days ago that never cleared (bug)

Users can't distinguish between these cases.

**Recommendation**: Include timestamp in response:
```typescript
interface PrScanStatusResponse {
  scanId: string;
  status: 'running' | 'completed' | 'failed' | 'not_found' | 'abandoned';
  startedAt?: string; // ISO timestamp
  abandonedAt?: string; // If TTL expired
  // ... existing fields
}
```

**UI Logic:**
```tsx
const scanAge = startedAt ? Date.now() - new Date(startedAt).getTime() : 0;
const isLikelyStuck = scanAge > 5 * 60 * 1000; // 5 minutes

if (isLikelyStuck) {
  return (
    <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-4">
      <AlertTriangle className="h-4 w-4 text-amber-400 mb-2" />
      <p className="text-sm text-content-primary">Operation may be stuck</p>
      <p className="text-xs text-content-tertiary">
        Started {formatRelative(startedAt)} and hasn't completed. 
        The system will auto-clear this in {Math.ceil((600 - scanAge/1000)/60)} minutes.
      </p>
      <Button size="sm" onClick={handleForceCancel}>Clear now</Button>
    </div>
  );
}
```

---

## Improvements

### 1. Auto-Recovery Success Notification
**Priority**: High  
**Benefit**: Builds trust by communicating that the system self-healed

**Pattern:**
When backend TTL expires and clears a stuck operation, emit a system event that triggers a toast:

```tsx
// Backend event emission
this.eventEmitter.emit('operation.auto-recovered', {
  orgId,
  operation: 'pr-scan', // or 'repo-switch'
  stuckDuration: '8m 32s',
  reason: 'ttl_expired'
});
```

**Frontend Toast (via use-system-event-toasts.ts):**
```tsx
toast.info(
  "Your stuck scan was automatically cleared. You can start a new one now.",
  {
    description: "The previous operation timed out after 10 minutes.",
    action: {
      label: "Start scan",
      onClick: () => startScan(repo)
    }
  }
);
```

**Why This Matters:**
Users who closed their browser mid-scan will return hours later to find it cleared. Without communication:
- "Did my scan complete?" (Uncertainty)
- "Can I scan again?" (Fear of duplicate)
- "Is something broken?" (Lost trust)

With communication:
- "Oh, it timed out. System handled it. I can retry." (Trust)

---

### 2. Progressive Timeout Communication
**Priority**: Medium  
**Benefit**: Set expectations and reduce anxiety during long operations

**Pattern:**
Show countdown when approaching TTL expiration:

```tsx
// After 8 minutes (80% of 10-min TTL)
{scanAge > 8 * 60 * 1000 && scanAge < 10 * 60 * 1000 && (
  <div className="text-xs text-amber-400 flex items-center gap-1.5">
    <Clock className="w-3 h-3" />
    <span>
      Operation will timeout in {Math.ceil((600 - scanAge/1000)/60)} min if not completed
    </span>
  </div>
)}
```

**Why This Works:**
- Nielsen Norman Group: "Being forthcoming and transparent about wait times reduces user uncertainty"
- Gives users context to decide: "Do I wait 2 more minutes or cancel now?"

---

### 3. Interrupted Operation Recovery
**Priority**: High  
**Benefit**: Graceful handling of browser close/refresh during operations

**Current Pattern (Excellent):**
```tsx
// use-pr-scan-polling.ts:98-105
if (s.status === 'not_found') {
  const snapshot = getScanSnapshot('prScan', orgIdRef.current ?? '');
  if (snapshot) {
    setInterrupted(true);
    setLastSnapshot(snapshot);
    setRunning(false);
    return;
  }
```

TinyOps already saves scan progress to localStorage and detects interruptions!

**Enhancement:**
Show a "Resume or Start Fresh" dialog:

```tsx
{interrupted && lastSnapshot && (
  <motion.div className="rounded-lg border border-blue-500/20 bg-blue-500/5 p-4">
    <div className="flex items-start gap-3">
      <History className="w-4 h-4 text-blue-400 mt-0.5" />
      <div className="flex-1 space-y-2">
        <p className="text-sm font-medium text-content-primary">
          Resume previous scan?
        </p>
        <p className="text-xs text-content-tertiary">
          You had a scan in progress ({lastSnapshot.scanned}/{lastSnapshot.total} PRs).
          Started {formatRelative(lastSnapshot.timestamp)}.
        </p>
        <div className="flex gap-2 pt-1">
          <Button size="sm" onClick={() => startScan(repo)}>
            Start fresh scan
          </Button>
          <Button size="sm" variant="ghost" onClick={() => clearScanSnapshot('prScan', orgId)}>
            Dismiss
          </Button>
        </div>
      </div>
    </div>
  </motion.div>
)}
```

**Why This Matters:**
Users who accidentally close their browser mid-scan get a clear path forward instead of confusion.

---

### 4. State Transition Timeline (Audit Trail)
**Priority**: Low  
**Benefit**: Transparency for debugging and trust-building

**Pattern:**
For operations that failed or recovered, show a timeline:

```tsx
<div className="space-y-2">
  <TimelineEvent time="2:34 PM" status="start">Scan started</TimelineEvent>
  <TimelineEvent time="2:34 PM" status="progress">Fetched 42 PRs</TimelineEvent>
  <TimelineEvent time="2:35 PM" status="progress">Analyzed 15 of 42</TimelineEvent>
  <TimelineEvent time="2:35 PM" status="stall">No progress for 15s</TimelineEvent>
  <TimelineEvent time="2:44 PM" status="timeout">Auto-cleared after 10 min</TimelineEvent>
</div>
```

**Implementation:**
Store phase transitions in Redis with timestamps:
```typescript
interface OperationAuditLog {
  orgId: string;
  operation: 'pr-scan' | 'repo-switch';
  events: Array<{
    timestamp: string;
    phase: string;
    progress?: { scanned: number; total: number };
    note?: string;
  }>;
}
```

**UI Location:**
Show in a collapsible "Operation History" section on the PR Health settings page or in the Operations Health Panel.

---

## Opportunities

### 1. Intelligent Retry with Backoff Hints
**Concept**: Learn from failure patterns and guide users

**Pattern:**
```tsx
// After 3 consecutive scan failures
{consecutiveFailures >= 3 && (
  <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-4">
    <TrendingUp className="w-4 h-4 text-amber-400 mb-2" />
    <p className="text-sm font-medium text-content-primary">
      Repeated failures detected
    </p>
    <p className="text-xs text-content-tertiary mb-3">
      Your last 3 scans failed. This usually means:
    </p>
    <ul className="text-xs text-content-tertiary space-y-1 list-disc list-inside mb-3">
      <li>GitHub API rate limits (wait 10-15 minutes)</li>
      <li>Repository access changed (re-authorize)</li>
      <li>Very large repo (contact support for higher limits)</li>
    </ul>
    <div className="flex gap-2">
      <Button size="sm" variant="secondary" onClick={() => navigate('/integrations')}>
        Re-authorize GitHub
      </Button>
      <Button size="sm" variant="ghost" onClick={() => window.open('mailto:support@tinyops.cc')}>
        Contact support
      </Button>
    </div>
  </div>
)}
```

**Why This Matters:**
Dev tools should be educational. If GitHub rate limits are the root cause, teach users how to identify and resolve it.

---

### 2. Background Operation Queue Visibility
**Concept**: Show all pending/running operations in one place

**Pattern:**
Add a global "Operations" indicator in the dashboard header:

```tsx
<Button variant="ghost" size="sm" onClick={() => setShowOperationsPanel(true)}>
  <Activity className="w-4 h-4" />
  {runningCount > 0 && (
    <span className="ml-1.5 text-xs">
      {runningCount} running
    </span>
  )}
</Button>
```

**Panel Content:**
```
Operations (2 running)

┌─────────────────────────────────────┐
│ 🔄 PR Scan - okekejr/cambridge      │
│    Analyzing 23 of 42 PRs           │
│    Started 2m ago                   │
│    [Continue in background] [Stop]  │
└─────────────────────────────────────┘

┌─────────────────────────────────────┐
│ ⏸️  Export audit logs               │
│    Queued - starts in ~30s          │
│    [Cancel]                         │
└─────────────────────────────────────┘
```

**Why This Matters:**
- Vercel's deployment dashboard shows all builds across projects
- Users can monitor multiple operations without navigating between pages
- Reduces "where did my scan go?" confusion

---

### 3. Predictive Stall Detection with ML
**Concept**: Detect abnormal operation duration before TTL expires

**Pattern:**
Track historical operation durations:
- P50 scan time for 40-PR repo: 18 seconds
- P95 scan time: 45 seconds
- Current scan: 90 seconds (>P95)

After crossing P95 threshold:
```tsx
<div className="text-xs text-amber-400 flex items-center gap-1.5">
  <AlertCircle className="w-3 h-3" />
  <span>
    Taking longer than usual (avg: 18s, current: 1m 30s)
  </span>
</div>
```

**Why This Matters:**
- Don't wait for arbitrary 15s stall threshold
- Learn from org-specific patterns (large repos always take 2 minutes)
- Set realistic expectations per operation type

---

### 4. Optimistic UI for Idempotent Operations
**Concept**: Show success immediately, sync in background

**When to Use:**
- Operations that are **idempotent** and **low-risk**
- Example: Re-scanning a repo (worst case: slightly stale data)

**Pattern:**
```tsx
const handleRescan = async () => {
  // Optimistically update UI
  setLastScanTime(new Date().toISOString());
  setScanning(true);
  
  // Start scan in background
  try {
    await apiClient.startPrScan(repo);
    // Poll for results
    pollingScan();
  } catch (err) {
    // Rollback optimistic update
    setLastScanTime(previousTime);
    setScanning(false);
    toast.error('Scan failed to start. Please retry.');
  }
};
```

**Why This Matters:**
- Linear's pattern: "Rather than waiting for confirmation, the interface updates immediately"
- Users can continue working while scan runs
- Reduces perceived latency

---

## Implementation Notes

### Backend Changes Required

1. **Add TTL Metadata to State Responses**
```typescript
// pr-health.service.ts
interface ScanState {
  scanId: string;
  status: 'running' | 'completed' | 'failed' | 'abandoned'; // Add 'abandoned'
  phase: PrScanPhase;
  progress: PrScanProgress | null;
  startedAt: number; // Add timestamp
  ttlExpiresAt: number; // Add TTL deadline
  abandonedAt?: number; // Add abandonment timestamp
  abandonReason?: 'ttl_expired' | 'force_cancelled' | 'server_restart';
  // ... existing fields
}
```

2. **Force Cancel Endpoint**
```typescript
// pr-health.controller.ts
@Post('force-cancel-scan')
@UseGuards(AuthGuard, OrgGuard)
async forceCancelScan(@Org() org: Organization) {
  return this.prHealthService.forceCancelScan(org.id);
}

// pr-health.service.ts
async forceCancelScan(orgId: string): Promise<{ cancelled: boolean; partialResults?: ScanResult }> {
  const state = await this.scanState.get(orgId);
  if (!state) return { cancelled: false };
  
  // Clear in-memory and Redis
  this.scanInProgress.delete(orgId);
  await this.scanState.set(orgId, {
    ...state,
    status: 'abandoned',
    abandonedAt: Date.now(),
    abandonReason: 'force_cancelled',
  });
  
  // Emit event for audit
  this.auditWriter.write({
    orgId,
    action: 'pr-scan.force-cancelled',
    resourceType: 'pr-health',
    // ...
  });
  
  return { cancelled: true, partialResults: state.result };
}
```

3. **Auto-Recovery Event Emission**
```typescript
// When TTL expires, before clearing:
if (now - state.startedAt > TTL_MS) {
  this.eventEmitter.emit('operation.auto-recovered', {
    orgId,
    operation: 'pr-scan',
    startedAt: state.startedAt,
    abandonedAt: now,
    reason: 'ttl_expired',
  });
  
  await this.scanState.set(orgId, {
    ...state,
    status: 'abandoned',
    abandonedAt: now,
    abandonReason: 'ttl_expired',
  });
}
```

### Frontend Components

1. **OperationStuckWarning.tsx** (New Component)
```tsx
interface Props {
  operation: 'scan' | 'switch';
  startedAt: string;
  ttlExpiresAt: string;
  onForceCancel: () => void;
  onDismiss: () => void;
}

export function OperationStuckWarning({ operation, startedAt, ttlExpiresAt, onForceCancel }: Props) {
  const age = Date.now() - new Date(startedAt).getTime();
  const timeUntilExpiry = new Date(ttlExpiresAt).getTime() - Date.now();
  
  return (
    <motion.div
      initial={{ opacity: 0, y: -10 }}
      animate={{ opacity: 1, y: 0 }}
      className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-4"
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className="w-4 h-4 text-amber-400 mt-0.5" />
        <div className="flex-1 space-y-2">
          <p className="text-sm font-medium text-content-primary">
            {operation === 'scan' ? 'Scan' : 'Switch'} appears stuck
          </p>
          <p className="text-xs text-content-tertiary">
            Started {formatRelative(startedAt)} with no progress. 
            The system will auto-clear in {formatDuration(timeUntilExpiry)}.
          </p>
          <div className="flex gap-2 pt-1">
            <Button size="sm" variant="destructive" onClick={onForceCancel}>
              <XCircle className="w-3 h-3 mr-1.5" />
              Stop and clear now
            </Button>
            <Button size="sm" variant="ghost" onClick={onDismiss}>
              Keep waiting
            </Button>
          </div>
        </div>
      </div>
    </motion.div>
  );
}
```

2. **use-operation-recovery-toasts.ts** (New Hook)
```tsx
import { useEffect } from 'react';
import { useSystemEvents } from '@/hooks/use-system-events';
import { toast } from 'sonner';

export function useOperationRecoveryToasts() {
  const events = useSystemEvents('operation.auto-recovered');
  
  useEffect(() => {
    if (!events.length) return;
    
    const latest = events[0];
    const operation = latest.operation === 'pr-scan' ? 'scan' : 'repo switch';
    
    toast.info(
      `Your stuck ${operation} was automatically cleared`,
      {
        description: `The operation timed out after ${formatDuration(latest.stuckDuration)}. You can start a new one now.`,
        action: {
          label: operation === 'scan' ? 'Start scan' : 'View status',
          onClick: () => {
            if (operation === 'scan') {
              window.location.href = '/dashboard/pr-health';
            }
          }
        }
      }
    );
  }, [events]);
}
```

3. **Update scan-reveal.tsx** to show stuck warning
```tsx
// Add after existing error state (line 94)
if (polling.isStuck && polling.startedAt && polling.ttlExpiresAt) {
  return (
    <OperationStuckWarning
      operation="scan"
      startedAt={polling.startedAt}
      ttlExpiresAt={polling.ttlExpiresAt}
      onForceCancel={async () => {
        await apiClient.forceCancelScan();
        polling.start(repo);
      }}
      onDismiss={() => polling.resetStallTimer()}
    />
  );
}
```

### Animation Recommendations (Premium Polish)

1. **Stall Transition Animation** (using GSAP)
```tsx
// When stall is detected, subtle attention-grab
useEffect(() => {
  if (!stalled || !progressBarRef.current) return;
  
  gsap.to(progressBarRef.current, {
    boxShadow: '0 0 12px rgba(251, 191, 36, 0.4)',
    duration: 0.8,
    repeat: 3,
    yoyo: true,
    ease: 'power2.inOut'
  });
}, [stalled]);
```

2. **Auto-Recovery Toast Animation**
```tsx
// Slide in from top-right with bounce
toast.info(message, {
  className: 'animate-slide-in-bounce',
  duration: 6000,
  icon: <CheckCircle className="text-emerald-500" />
});

// CSS
@keyframes slide-in-bounce {
  0% { transform: translateX(100%); opacity: 0; }
  60% { transform: translateX(-10px); opacity: 1; }
  80% { transform: translateX(5px); }
  100% { transform: translateX(0); }
}
```

3. **Force Cancel Confirmation** (destructive action)
```tsx
// Shake animation before cancel
const handleForceCancel = () => {
  gsap.to(operationCardRef.current, {
    x: [-5, 5, -5, 5, 0],
    duration: 0.4,
    ease: 'power2.out',
    onComplete: () => {
      apiClient.forceCancelScan().then(() => {
        // Fade out with scale
        gsap.to(operationCardRef.current, {
          opacity: 0,
          scale: 0.95,
          duration: 0.3,
          onComplete: onComplete
        });
      });
    }
  });
};
```

### State Machine Diagram

```
┌─────────────────────────────────────────────────────────────┐
│                    Operation Lifecycle                       │
└─────────────────────────────────────────────────────────────┘

[IDLE] ──(user triggers)──> [QUEUED] ──(worker picks up)──> [RUNNING]
                                                                 │
                           ┌─────────────────────────────────────┤
                           │                                     │
                           │                                     │
               (success)   │         (error)          (timeout/TTL)
                           │                                     │
                           ▼                                     ▼
                      [COMPLETED]                          [ABANDONED]
                           │                                     │
                           │                              (15min cleanup)
                           │                                     │
                           └──────────(archive)─────────────────▼
                                                            [CLEARED]
                                                                 │
                                                          (user retriggers)
                                                                 │
                                                                 ▼
                                                             [IDLE]

User Actions:
- At [RUNNING]: "Continue in background" (detach polling)
- At [RUNNING] + stalled: "Force cancel" → [ABANDONED]
- At [ABANDONED]: "Retry" → [QUEUED]
- At [COMPLETED]: View results
```

### Copy Guidelines (Dev Tool Voice)

**Tone**: Transparent, technically accurate, not condescending

**Good Examples:**
✅ "Your scan timed out after 10 minutes. The server cleared it automatically."
✅ "This operation appears stuck. You can force-clear it now or wait for auto-cleanup."
✅ "Scan completed with partial results — 23 of 42 PRs checked before timeout."

**Avoid:**
❌ "Oops! Something went wrong." (Too vague)
❌ "Please try again later." (No context)
❌ "Don't worry, we've got this!" (Too casual for dev tools)
❌ "Your scan failed." (If it was abandoned, say "abandoned" or "timed out")

**Specific Terminology:**
- "Timed out" (not "expired")
- "Auto-cleared" (not "cleaned up")
- "Force-cancel" (not "abort" or "kill")
- "Partial results" (not "incomplete scan")
- "Appears stuck" (not "is stuck" — you're inferring based on duration)

---

## Design Mockup Concepts

### 1. Stuck Operation Warning Card

```
┌──────────────────────────────────────────────────────┐
│  ⚠️  Scan appears stuck                              │
│                                                       │
│  Started 5m ago with no progress. The system will    │
│  auto-clear in 5 min if not completed.               │
│                                                       │
│  This usually means:                                 │
│  • GitHub API rate limits reached                    │
│  • Repository is very large (>1000 PRs)              │
│  • Network connectivity issues                       │
│                                                       │
│  ┌─────────────────┐  ┌──────────────┐              │
│  │  Stop and clear  │  │ Keep waiting │              │
│  └─────────────────┘  └──────────────┘              │
└──────────────────────────────────────────────────────┘
```

### 2. Auto-Recovery Toast

```
┌──────────────────────────────────────────────────────┐
│  ✓  Your stuck scan was automatically cleared        │
│                                                       │
│  The operation timed out after 10 minutes.           │
│  You can start a new one now.                        │
│                                                       │
│                              ┌─────────────┐         │
│                              │ Start scan  │         │
│                              └─────────────┘         │
└──────────────────────────────────────────────────────┘
```

### 3. Interrupted Operation Resume Dialog

```
┌──────────────────────────────────────────────────────┐
│  🔄  Resume previous scan?                           │
│                                                       │
│  You had a scan in progress (15/42 PRs checked).     │
│  Started 23 minutes ago.                             │
│                                                       │
│  The scan may have timed out or you closed your      │
│  browser. Would you like to start fresh?             │
│                                                       │
│  ┌──────────────────┐  ┌──────────┐                 │
│  │ Start fresh scan │  │ Dismiss  │                 │
│  └──────────────────┘  └──────────┘                 │
└──────────────────────────────────────────────────────┘
```

### 4. Operation Timeline (Collapsed by Default)

```
PR Health Scan · Failed

▼ Operation timeline

2:34 PM  Started scan
2:34 PM  Fetched 42 pull requests  
2:35 PM  Analyzed 15 of 42 PRs
2:35 PM  ⚠️ No progress detected (15s)
2:36 PM  Still stuck (1m 15s)
2:44 PM  Auto-cleared after 10 min timeout

[Start new scan]
```

---

## Summary & Recommendations

### Immediate Priority (Ship with #412 fix)

1. ✅ **Add `startedAt` and `ttlExpiresAt` to state responses**
   - Enables stuck detection on frontend
   - No breaking changes (optional fields)

2. ✅ **Add `abandoned` status and `abandonReason` field**
   - Distinguish between active failure and TTL expiration
   - Frontend can show "timed out" vs "failed" messaging

3. ✅ **Implement force-cancel endpoint**
   - `POST /api/pr-health/force-cancel-scan`
   - Clears Sets + Redis immediately
   - Audit log for debugging

4. ✅ **Show stuck warning after 5 minutes** (50% of TTL)
   - `OperationStuckWarning` component
   - "Force cancel" button
   - Countdown to auto-clear

### Short-Term (Next sprint)

5. ✅ **Auto-recovery toast notification**
   - Listen for `operation.auto-recovered` event
   - Show "Your stuck scan was cleared" toast
   - Action button to retry

6. ✅ **Interrupted operation recovery**
   - Already have localStorage snapshots
   - Add "Resume or Start Fresh" dialog
   - Clear old snapshots on completion

### Long-Term (Premium polish)

7. 🎨 **Background operations queue panel**
   - Global "Operations" button in header
   - List all running/queued operations
   - Inspired by Vercel deployment list

8. 🎨 **Operation timeline/audit trail**
   - Store phase transitions with timestamps
   - Show in collapsible "Operation History" section
   - Great for debugging and transparency

9. 🤖 **Predictive stall detection with ML**
   - Track P50/P95 operation durations per org
   - Alert when current operation exceeds P95
   - Set realistic expectations

### Visual Design Standards

**Colors:**
- Stuck/Warning: `amber-500` (existing pattern)
- Stalled/Critical: `red-500` (existing pattern)  
- Auto-recovered: `emerald-500` (success)
- In-progress: `accent` (brand blue)

**Icons:**
- Stuck: `<AlertTriangle>` (amber)
- Timeout: `<Clock>` (amber)
- Force cancel: `<XCircle>` (red)
- Auto-recovered: `<CheckCircle>` (emerald)
- Interrupted: `<History>` (blue)

**Animations:**
- Stuck state: Subtle amber glow pulse (GSAP)
- Force cancel: Shake + fade out
- Auto-recovery toast: Slide-in-bounce from top-right
- Progress bar stall: Pause animation, add subtle pulse

---

## Conclusion

Issue #412's backend fix (TTL-based maps) solves the **technical** problem of stuck operations. But the **UX opportunity** is to turn this reliability improvement into a trust-building feature.

**Key Insight:** Dev tool users appreciate transparency. Don't hide the recovery mechanism — celebrate it. Show them:
- "We detected your operation was stuck"
- "We cleared it automatically after 10 minutes"
- "You can retry now, or force-cancel if you don't want to wait"

This positions TinyOps as **intelligent and self-healing** rather than just "not broken." That's the difference between meeting expectations and exceeding them.

The existing codebase already has excellent patterns (stall detection, degraded timeline, interrupted recovery). This review extends those patterns to cover the new TTL-based recovery flow, ensuring a consistent and premium error recovery experience.
