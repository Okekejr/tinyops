import { eq, SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';

export function whereActive(deletionStatusColumn: PgColumn): SQL {
  return eq(deletionStatusColumn, 'active');
}
