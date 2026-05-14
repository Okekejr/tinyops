import { Injectable, Logger } from '@nestjs/common';
import { eq, count } from 'drizzle-orm';
import { getDb, organizations, orgMembers, integrations } from '@tinyops/db';
import { BOOTSTRAP_COLLABORATIVE_DATA, type PopularRule } from './bootstrap-data';

export interface OrgProfile {
  teamSizeBucket: string;
  connectedIntegrations: string[];
  profileKey: string;
}

@Injectable()
export class SimilarityService {
  private readonly logger = new Logger(SimilarityService.name);

  async getOrgProfile(orgId: string): Promise<OrgProfile> {
    const db = getDb();

    const [memberCount] = await db
      .select({ count: count() })
      .from(orgMembers)
      .where(eq(orgMembers.orgId, orgId));

    const connectedIntegrations = await db
      .select({ provider: integrations.provider })
      .from(integrations)
      .where(eq(integrations.orgId, orgId));

    const teamSize = memberCount?.count ?? 1;
    const teamSizeBucket = teamSize >= 5 ? 'team_5_plus' : teamSize >= 3 ? 'team_3_plus' : 'team_any';
    const providers = connectedIntegrations.map((i) => i.provider).sort();

    const profileKey = [...providers, teamSizeBucket].join('+');

    return { teamSizeBucket, connectedIntegrations: providers, profileKey };
  }

  async getPopularRulesForProfile(profile: OrgProfile): Promise<PopularRule[]> {
    const candidates: PopularRule[] = [];

    for (const [key, rules] of Object.entries(BOOTSTRAP_COLLABORATIVE_DATA)) {
      if (this.profileMatchesKey(profile, key)) {
        candidates.push(...rules);
      }
    }

    return candidates
      .filter((r) => r.adoptionRate >= 60)
      .filter((r) => r.requiredIntegrations.every((p) => profile.connectedIntegrations.includes(p)))
      .sort((a, b) => b.adoptionRate - a.adoptionRate);
  }

  private profileMatchesKey(profile: OrgProfile, key: string): boolean {
    const parts = key.split('+');
    const keyIntegrations = parts.filter((p) => !p.startsWith('team_'));
    const keyTeamSize = parts.find((p) => p.startsWith('team_'));

    const hasIntegrations = keyIntegrations.every((p) =>
      profile.connectedIntegrations.includes(p),
    );

    if (!hasIntegrations) return false;

    if (!keyTeamSize) return true;

    if (keyTeamSize === 'team_any') return true;
    if (keyTeamSize === 'team_3_plus') {
      return profile.teamSizeBucket === 'team_3_plus' || profile.teamSizeBucket === 'team_5_plus';
    }
    if (keyTeamSize === 'team_5_plus') {
      return profile.teamSizeBucket === 'team_5_plus';
    }

    return false;
  }
}
