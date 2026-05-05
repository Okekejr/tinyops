import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

export * from './schema';
export { whereActive } from './helpers/soft-delete';

const connectionString = process.env.DATABASE_URL;

let db: ReturnType<typeof drizzle<typeof schema>>;
let rawClient: ReturnType<typeof postgres>;

export function getDb() {
  if (!db) {
    if (!connectionString) {
      throw new Error('DATABASE_URL environment variable is required');
    }
    const client = postgres(connectionString, { max: 20 });
    db = drizzle(client, { schema });
  }
  return db;
}

export function getRawClient() {
  if (!rawClient) {
    if (!connectionString) {
      throw new Error('DATABASE_URL environment variable is required');
    }
    rawClient = postgres(connectionString, { max: 5 });
  }
  return rawClient;
}

export type Database = ReturnType<typeof getDb>;
