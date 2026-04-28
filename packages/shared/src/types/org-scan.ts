export interface OrgScanFinding {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  category: 'branch-protection' | 'codeowners' | 'review-policy';
  title: string;
  detail: string;
  repo: string;
  repoUrl?: string;
  suggestedTemplateId?: string;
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
}

export interface OrgScanResult {
  findings: OrgScanFinding[];
  suggestions: PolicySuggestion[];
  summary: {
    totalRepos: number;
    reposScanned: number;
    unprotectedRepos: number;
    issuesFound: number;
  };
  partial: boolean;
  partialReason?: string;
  cachedAt?: string;
}
