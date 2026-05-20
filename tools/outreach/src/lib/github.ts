import { Octokit } from "@octokit/rest";
import { throttling } from "@octokit/plugin-throttling";
import { getEnv } from "./env.js";
import { getCached, setCache } from "./cache.js";

const ThrottledOctokit = Octokit.plugin(throttling);

type OctokitInstance = InstanceType<typeof ThrottledOctokit>;

let _octokit: OctokitInstance | null = null;

export function getOctokit(): OctokitInstance {
  if (_octokit) return _octokit;
  const env = getEnv();
  _octokit = new ThrottledOctokit({
    auth: env.GITHUB_TOKEN,
    throttle: {
      onRateLimit: (retryAfter: number, options: Record<string, unknown>, octokit: unknown, retryCount: number) => {
        console.log(
          `Rate limit hit for ${(options as { url?: string }).url}, waiting ${retryAfter}s (attempt ${retryCount + 1})`
        );
        return retryCount < 3;
      },
      onSecondaryRateLimit: (retryAfter: number, options: Record<string, unknown>, octokit: unknown, retryCount: number) => {
        console.log(`Secondary rate limit for ${(options as { url?: string }).url}, waiting ${retryAfter}s (attempt ${retryCount + 1})`);
        if (retryCount >= 5) return false;
        return true;
      },
    },
  });
  return _octokit;
}

export type GitHubUser = {
  login: string;
  type: string;
};

export type GitHubProfile = {
  login: string;
  name: string | null;
  bio: string | null;
  company: string | null;
  location: string | null;
  blog: string | null;
  email: string | null;
  followers: number;
  following: number;
  public_repos: number;
  hireable: boolean | null;
  created_at: string;
  updated_at: string;
  twitter_username: string | null;
};

export type GitHubRepo = {
  name: string;
  stargazers_count: number;
  description: string | null;
};

export async function fetchStargazers(
  owner: string,
  repo: string,
  maxItems: number
): Promise<GitHubUser[]> {
  const env = getEnv();
  const cacheKey = `stargazers:${owner}/${repo}:${maxItems}`;
  const cached = getCached<GitHubUser[]>(cacheKey, env.GITHUB_CACHE_TTL_DAYS);
  if (cached) {
    console.log(`  [cache hit] ${owner}/${repo} stargazers (${cached.length})`);
    return cached;
  }

  const octokit = getOctokit();
  const perPage = 100;
  const totalPages = Math.ceil(maxItems / perPage);
  const users: GitHubUser[] = [];

  try {
    for (let page = 1; page <= totalPages; page++) {
      const { data } = await octokit.activity.listStargazersForRepo({
        owner,
        repo,
        per_page: perPage,
        page,
      });

      if (!data || data.length === 0) break;

      for (const item of data) {
        const user = (typeof item === "object" && "user" in item ? item.user : item) as GitHubUser;
        if (user) users.push({ login: user.login, type: (user as { type?: string }).type || "User" });
      }

      if (data.length < perPage) break;
    }
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 404) {
      console.log(`  [skip] ${owner}/${repo} not found (404)`);
      return [];
    }
    throw err;
  }

  setCache(cacheKey, users);
  return users;
}

export async function fetchProfile(login: string): Promise<GitHubProfile | null> {
  const env = getEnv();
  const cacheKey = `profile:${login}`;
  const cached = getCached<GitHubProfile>(cacheKey, env.GITHUB_CACHE_TTL_DAYS);
  if (cached) return cached;

  const octokit = getOctokit();
  try {
    const { data } = await octokit.users.getByUsername({ username: login });
    const profile: GitHubProfile = {
      login: data.login,
      name: data.name,
      bio: data.bio,
      company: data.company,
      location: data.location,
      blog: data.blog,
      email: data.email,
      followers: data.followers ?? 0,
      following: data.following ?? 0,
      public_repos: data.public_repos ?? 0,
      hireable: data.hireable,
      created_at: data.created_at,
      updated_at: data.updated_at,
      twitter_username: data.twitter_username ?? null,
    };
    setCache(cacheKey, profile);
    return profile;
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 404) return null;
    throw err;
  }
}

export async function fetchTopRepos(
  login: string,
  limit = 5
): Promise<GitHubRepo[]> {
  const env = getEnv();
  const cacheKey = `repos:${login}:${limit}`;
  const cached = getCached<GitHubRepo[]>(cacheKey, env.GITHUB_CACHE_TTL_DAYS);
  if (cached) return cached;

  const octokit = getOctokit();
  try {
    const { data } = await octokit.repos.listForUser({
      username: login,
      sort: "updated",
      per_page: 30,
      type: "owner",
    });

    const repos = data
      .sort((a, b) => (b.stargazers_count ?? 0) - (a.stargazers_count ?? 0))
      .slice(0, limit)
      .map((r) => ({
        name: r.name,
        stargazers_count: r.stargazers_count ?? 0,
        description: r.description,
      }));

    setCache(cacheKey, repos);
    return repos;
  } catch {
    return [];
  }
}
