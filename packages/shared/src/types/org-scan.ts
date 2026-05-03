export interface OrgScanFinding {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  category: 'branch-protection' | 'codeowners' | 'review-policy' | 'ci-workflow';
  title: string;
  detail: string;
  repo: string;
  repoUrl?: string;
  suggestedTemplateId?: string;
  githubProtection?: {
    requiredReviewers: number;
    dismissStaleReviews: boolean;
    requireStatusChecks: boolean;
    statusCheckContexts: string[];
    enforceAdmins: boolean;
    restrictPushes: boolean;
  };
}

export interface PolicySuggestion {
  id: string;
  templateId: string | null;
  name: string;
  description: string;
  reason: string;
  repos: string[];
  enforcementLevel: 'advisory';
  preChecked: boolean;
  category: 'branch-protection' | 'code-review' | 'testing' | 'pr-quality';
  githubEquivalent?: {
    label: string;
    status: 'none' | 'partial' | 'full';
  };
}

export interface ScanFailedRepo {
  name: string;
  reason: string;
  retryable: boolean;
}

export interface OrgScanResult {
  findings: OrgScanFinding[];
  suggestions: PolicySuggestion[];
  summary: {
    totalRepos: number;
    totalAvailable?: number;
    reposScanned: number;
    unprotectedRepos: number;
    issuesFound: number;
  };
  partial: boolean;
  partialReason?: string;
  failedRepos?: ScanFailedRepo[];
  cachedAt?: string;
}

export type ScanPhase = 'connecting' | 'discovering' | 'scanning' | 'analyzing' | 'complete' | 'failed';

export interface ScanStatusResponse {
  scanId: string;
  status: 'running' | 'completed' | 'failed' | 'not_found';
  phase: ScanPhase;
  progress: {
    total: number;
    scanned: number;
    currentRepo: string;
    recentRepos: string[];
  } | null;
  result?: OrgScanResult;
  error?: string;
}
