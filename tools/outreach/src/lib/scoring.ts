import type { Candidate } from "../types.js";

const TITLE_REGEX =
  /staff|principal|engineering manager|director of eng|head of (platform|devex|developer productivity|infra|sre|engineering)|cto/i;

const MEGACORP_DENYLIST = [
  "google",
  "meta",
  "facebook",
  "amazon",
  "aws",
  "microsoft",
  "apple",
  "netflix",
  "uber",
  "airbnb",
  "stripe",
  "salesforce",
  "oracle",
  "ibm",
  "intel",
  "nvidia",
  "cisco",
  "adobe",
  "twitter",
  "x corp",
  "red hat",
  "redhat",
  "vmware",
  "sap",
  "palantir",
  "snowflake",
  "databricks",
  "linkedin",
];

const GOVERNMENT_KEYWORDS = [
  "cdc",
  "centers for disease control",
  "nih",
  "national institutes of health",
  "nasa",
  "government",
  "gov",
  "federal",
  "department of",
  "ministry",
  "us army",
  "us navy",
  "defense",
  "defence",
  "usda",
  "fda",
  "dhs",
  "homeland security",
];

const COMPETITOR_COMPANIES = [
  "sonarsource",
  "sonarqube",
  "mergify",
  "renovate",
  "dependabot",
  "snyk",
  "trunk",
  "allstar",
  "policybot",
];

export function isMegacorp(company: string | null): boolean {
  if (!company) return false;
  const normalized = company.replace(/^@/, "").trim().toLowerCase();
  return MEGACORP_DENYLIST.some(
    (corp) => normalized === corp || normalized.includes(corp)
  );
}

export function isGovernment(company: string | null, bio: string | null): boolean {
  const text = [company, bio].filter(Boolean).join(" ").toLowerCase();
  return GOVERNMENT_KEYWORDS.some((kw) => text.includes(kw));
}

export function isCompetitor(company: string | null): boolean {
  if (!company) return false;
  const normalized = company.replace(/^@/, "").trim().toLowerCase();
  return COMPETITOR_COMPANIES.some(
    (comp) => normalized === comp || normalized.includes(comp)
  );
}

export function isSoloDev(company: string | null, login: string): boolean {
  if (!company) return false;
  const normalized = company.replace(/^@_?/, "").trim().toLowerCase();
  const loginLower = login.toLowerCase();
  if (normalized === loginLower) return true;
  // Company is just a @ handle that closely matches login
  if (company.startsWith("@") && (normalized.includes(loginLower) || loginLower.includes(normalized))) return true;
  return false;
}

export function scoreCandidate(
  candidate: Omit<Candidate, "score" | "signals">
): { score: number; signals: string[] } {
  let score = 0;
  const signals: string[] = [];

  // +5 per competitor repo starred
  const repoCount = candidate.starredRepos.length;
  score += repoCount * 5;
  if (repoCount > 1) {
    signals.push(`starred ${candidate.starredRepos.join(" + ")}`);
  } else if (repoCount === 1) {
    signals.push(`starred ${candidate.starredRepos[0]}`);
  }

  // +3 if bio matches title regex
  if (candidate.bio && TITLE_REGEX.test(candidate.bio)) {
    score += 3;
    const match = candidate.bio.match(TITLE_REGEX);
    signals.push(`bio matches '${match?.[0]}'`);
  }

  // +2 if company is set and not in denylist
  if (candidate.company && !isMegacorp(candidate.company)) {
    score += 2;
    signals.push(`works at ${candidate.company}`);
  }

  // -5 if government
  if (isGovernment(candidate.company, candidate.bio)) {
    score -= 5;
    signals.push("government (disqualifier)");
  }

  // -5 if direct competitor
  if (isCompetitor(candidate.company)) {
    score -= 5;
    signals.push("competitor (disqualifier)");
  }

  // -3 if solo dev (company = own handle)
  if (isSoloDev(candidate.company, candidate.login)) {
    score -= 3;
    signals.push("solo dev (company = self)");
  }

  // +2 if updated_at within last 90 days
  const ninetyDaysAgo = Date.now() - 90 * 24 * 60 * 60 * 1000;
  if (new Date(candidate.updatedAt).getTime() > ninetyDaysAgo) {
    score += 2;
    signals.push("active in last 90 days");
  }

  // +1 if blog field is set and looks like a real URL
  if (candidate.blog && /^https?:\/\/.+\..+/.test(candidate.blog)) {
    score += 1;
    signals.push("has blog/portfolio");
  }

  // +1 if Twitter handle detectable
  if (candidate.twitterUrl) {
    score += 1;
    signals.push("has Twitter");
  }

  // +3 if hireable === false AND followers > 100
  if (candidate.hireable === false && candidate.followers > 100) {
    score += 3;
    signals.push("established engineer (not job hunting, 100+ followers)");
  }

  return { score, signals };
}
