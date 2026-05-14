import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

export * from './schema';
export { whereActive } from './helpers/soft-delete';

const connectionString = process.env.DATABASE_URL;

const POOL_MAX = 10;

let peakConcurrentQueries = 0;
let activeConcurrentQueries = 0;

const POOL_CONFIG: Parameters<typeof postgres>[1] = {
  max: POOL_MAX,
  idle_timeout: 20,
  connect_timeout: 10,
};

let db: ReturnType<typeof drizzle<typeof schema>>;
let rawClient: ReturnType<typeof postgres>;

export function getDb() {
  if (!db) {
    if (!connectionString) {
      throw new Error('DATABASE_URL environment variable is required');
    }
    const client = postgres(connectionString, POOL_CONFIG);
    db = drizzle(client, { schema });
  }
  return db;
}

export function getRawClient() {
  if (!rawClient) {
    if (!connectionString) {
      throw new Error('DATABASE_URL environment variable is required');
    }
    rawClient = postgres(connectionString, POOL_CONFIG);
  }
  return rawClient;
}

export function trackQueryStart() {
  activeConcurrentQueries++;
  if (activeConcurrentQueries > peakConcurrentQueries) {
    peakConcurrentQueries = activeConcurrentQueries;
  }
}

export function trackQueryEnd() {
  activeConcurrentQueries = Math.max(0, activeConcurrentQueries - 1);
}

export function getPoolStats() {
  return {
    maxPerPool: POOL_MAX,
    totalMax: POOL_MAX * 2,
    activeConcurrentQueries,
    peakConcurrentQueries,
  };
}

export function resetPeakStats() {
  peakConcurrentQueries = activeConcurrentQueries;
}

export type Database = ReturnType<typeof getDb>;
