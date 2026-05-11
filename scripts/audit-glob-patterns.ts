import { drizzle } from 'drizzle-orm/node-postgres';
import { rules } from '@tinyops/db';
import { sql } from 'drizzle-orm';
import picomatch from 'picomatch';

function oldGlobMatch(value: string, pattern: string): boolean {
  const regex = new RegExp(
    '^' +
      pattern
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '.*')
        .replace(/\?/g, '.') +
      '$',
  );
  return regex.test(value);
}

function newGlobMatch(value: string, pattern: string): boolean {
  if (!pattern) return false;
  const normalized = pattern.replace(/\*{2,}/g, '**');
  const isMatch = picomatch(normalized, { dot: true, matchBase: !normalized.includes('/') });
  return isMatch(value);
}

const testValues = [
  'src/deep/nested/file.ts',
  'src/file.ts',
  'src/.hidden/file.ts',
  'package.json',
  'src/components/Button.test.tsx',
  'apps/api/src/main.ts',
  'config.yaml',
  'app.test.ts',
  'README.md',
  '.env.local',
  'src/utils/helpers.test.ts',
  'tests/integration/auth.spec.ts',
];

async function audit() {
  const db = drizzle(process.env.DATABASE_URL!);

  const matchingRules = await db
    .select({
      id: rules.id,
      orgId: rules.orgId,
      name: rules.name,
      conditionConfig: rules.conditionConfig,
    })
    .from(rules)
    .where(
      sql`condition_config IS NOT NULL AND condition_config->>'operator' IN ('matches', 'any_match', 'none_match')`
    )
    .limit(1000);

  const breakingChanges: Array<{
    ruleId: string;
    orgId: string;
    ruleName: string;
    pattern: string;
    differences: string[];
  }> = [];

  for (const rule of matchingRules) {
    const config = rule.conditionConfig as { value?: unknown } | null;
    if (!config || typeof config.value !== 'string') continue;
    const pattern = config.value;

    const differences: string[] = [];
    for (const testValue of testValues) {
      const oldResult = oldGlobMatch(testValue, pattern);
      const newResult = newGlobMatch(testValue, pattern);
      if (oldResult !== newResult) {
        differences.push(
          `"${testValue}": old=${oldResult}, new=${newResult}`
        );
      }
    }

    if (differences.length > 0) {
      breakingChanges.push({
        ruleId: rule.id,
        orgId: rule.orgId!,
        ruleName: rule.name,
        pattern,
        differences,
      });
    }
  }

  console.log(`\nAudit Results:`);
  console.log(`Total rules with glob operators: ${matchingRules.length}`);
  console.log(`Rules with behavioral changes: ${breakingChanges.length}`);

  if (breakingChanges.length > 0) {
    console.log(`\nBreaking Changes:`);
    for (const change of breakingChanges) {
      console.log(`  Rule: ${change.ruleName} (${change.ruleId})`);
      console.log(`  Org: ${change.orgId}`);
      console.log(`  Pattern: ${change.pattern}`);
      console.log(`  Differences:`);
      for (const diff of change.differences) {
        console.log(`    - ${diff}`);
      }
    }
  } else {
    console.log(`\n✓ No behavioral changes detected. Safe to deploy.`);
  }

  process.exit(breakingChanges.length > 0 ? 1 : 0);
}

audit().catch((err) => {
  console.error('Audit failed:', err);
  process.exit(2);
});
