// PR Health scan result types — canonical source for both backend and frontend

export interface Finding {
  prNumber: number;
  prTitle: string;
  author: string;
  rule: string;
  severity: 'warning' | 'ok';
  detail: string;
  value: number | null;
  url: string;
  id?: string;
  status?: string;
  snoozedUntil?: string | null;
  lastSeenAt?: string;
  lastAlertedAt?: string;
}

export interface ScanResult {
  repo: string;
  totalPrs: number;
  findings: Finding[];
  score: number | null;
  scannedAt: string;
  empty: boolean;
  partial?: boolean;
  partialReason?: string;
}

// Async operation types — fire-and-poll pattern

export type SwitchPhase = 'validating' | 'deactivating' | 'activating' | 'scanning' | 'complete' | 'failed';

export type PrScanPhase = 'connecting' | 'fetching_prs' | 'analyzing' | 'complete' | 'failed';

export interface SwitchProgress {
  phase: SwitchPhase;
  scanProgress?: { scanned: number; total: number };
  progressStale?: boolean;
}

export interface PrScanProgress {
  scanned: number;
  total: number;
  currentPr?: { number: number; title: string };
  progressStale?: boolean;
}

export interface SwitchStatusResponse {
  switchId: string;
  targetRepo: string;
  status: 'running' | 'completed' | 'failed' | 'not_found' | 'abandoned';
  phase: SwitchPhase;
  progress: SwitchProgress | null;
  result?: ScanResult;
  error?: string;
  details?: Record<string, unknown>;
  startedAt?: string;
  ttlExpiresAt?: string;
  abandonedAt?: string;
  abandonReason?: 'ttl_expired' | 'force_cancelled';
}

export interface PrScanStatusResponse {
  scanId: string;
  status: 'running' | 'completed' | 'failed' | 'not_found' | 'abandoned';
  phase: PrScanPhase;
  progress: PrScanProgress | null;
  result?: ScanResult;
  error?: string;
  partial?: boolean;
  partialReason?: string;
  startedAt?: string;
  ttlExpiresAt?: string;
  abandonedAt?: string;
  abandonReason?: 'ttl_expired' | 'force_cancelled';
}
