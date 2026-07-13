import { Pool } from 'pg';

// Integration tests run against a real local Postgres (see docs/README for
// setup) rather than a mock -- the whole point of these tests is to prove
// the SKIP LOCKED claim query behaves correctly under real concurrent
// transactions, which no mock can meaningfully simulate.
export const testPool = new Pool({
  connectionString: process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/jobscheduler_test',
});
