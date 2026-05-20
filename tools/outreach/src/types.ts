export type Candidate = {
  login: string;
  name: string | null;
  bio: string | null;
  company: string | null;
  location: string | null;
  blog: string | null;
  email: string | null;
  followers: number;
  publicRepos: number;
  hireable: boolean | null;
  createdAt: string;
  updatedAt: string;
  starredRepos: string[];
  topRepos: { name: string; stars: number; description: string | null }[];
  twitterUrl: string | null;
  linkedinUrl: string | null;
  score: number;
  signals: string[];
  githubUrl: string;
};

export type CandidateOutput = {
  generatedAt: string;
  sourceRepos: string[];
  totalStargazers: number;
  totalCandidates: number;
  candidates: Candidate[];
};

export type OutreachMessages = {
  connection_request: string;
  github_message: string;
  followup_dm: string;
};

export type CandidateStatus =
  | "queued"
  | "connection_sent"
  | "connected"
  | "dm_sent"
  | "replied"
  | "booked"
  | "dp"
  | "passed";
