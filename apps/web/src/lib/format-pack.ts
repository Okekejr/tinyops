const PACK_NAMES: Record<string, string> = {
  'pr-health': 'PR Health',
  'deploy-safety': 'Deploy Safety',
  'cost-guard': 'Cost Guard',
};

export function formatPackName(packId: string): string {
  return PACK_NAMES[packId] ?? packId.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}
