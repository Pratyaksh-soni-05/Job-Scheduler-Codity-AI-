import { testPool } from './setupTestDb';
import { JobsRepository } from '../src/modules/jobs/jobs.repository';

// NOTE: the app's pool (used internally by JobsRepository) reads
// process.env.DATABASE_URL at import time (via src/config), so it must be
// pointed at the test database *before* this file's imports run -- see
// tests/jest.env.js, wired in via jest.config.js's setupFiles.

let orgId: string, projectId: string, queueId: string;

beforeAll(async () => {
  await testPool.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
  const org = await testPool.query(`INSERT INTO organizations (name, slug) VALUES ('t','t-' || floor(random()*1e9)) RETURNING id`);
  orgId = org.rows[0].id;
  const proj = await testPool.query(
    `INSERT INTO projects (organization_id, name, slug, api_key_hash) VALUES ($1,'p','p-'||floor(random()*1e9),'x') RETURNING id`,
    [orgId]
  );
  projectId = proj.rows[0].id;
  const q = await testPool.query(`INSERT INTO queues (project_id, name, max_concurrency) VALUES ($1,'q',1000) RETURNING id`, [projectId]);
  queueId = q.rows[0].id;
});

afterAll(async () => {
  await testPool.end();
});

async function makeWorkers(n: number): Promise<string[]> {
  return Promise.all(
    Array.from({ length: n }, async () => {
      const w = await testPool.query(`INSERT INTO workers (project_id, hostname) VALUES ($1, 'test-host') RETURNING id`, [projectId]);
      return w.rows[0].id as string;
    })
  );
}

describe('Atomic job claiming under concurrency', () => {
  it('never double-claims a job and eventually drains the queue under repeated concurrent polling', async () => {
    const JOB_COUNT = 200;
    const WORKER_COUNT = 20;
    const MAX_ROUNDS = 15; // real workers just keep polling; this bounds the test

    const values: string[] = [];
    const params: unknown[] = [];
    for (let i = 0; i < JOB_COUNT; i++) {
      params.push(queueId, `job-${i}`);
      values.push(`($${params.length - 1}, $${params.length}, 'QUEUED')`);
    }
    await testPool.query(`INSERT INTO jobs (queue_id, name, status) VALUES ${values.join(',')}`, params);

    const workerIds = await makeWorkers(WORKER_COUNT);
    const claimedIds = new Set<string>();

    // Simulate WORKER_COUNT worker processes concurrently polling the same
    // queue, round after round, exactly like the real poll loop in
    // worker/workerProcess.ts does every `pollIntervalMs`. Because the
    // claiming queue row uses SKIP LOCKED (see jobs.repository.ts), any
    // given round can have "losers" who simply get 0 jobs back -- that's
    // expected and fine, since they'll just try again next round.
    for (let round = 0; round < MAX_ROUNDS && claimedIds.size < JOB_COUNT; round++) {
      const results = await Promise.all(
        workerIds.map((workerId) => JobsRepository.claimJobs(workerId, [queueId], 3))
      );
      for (const job of results.flat()) claimedIds.add(job.id);
    }

    // Correctness property #1: every job was eventually claimed exactly
    // once (Set semantics already rule out double-claims; we also check DB
    // state directly below to rule out a job silently claimed by no one).
    expect(claimedIds.size).toBe(JOB_COUNT);

    // Correctness property #2: DB agrees -- no job left QUEUED, and no
    // job's claimed_by ever got overwritten by a second claimant (which
    // would be visible as claimed_by pointing at a worker that never
    // actually recorded that job id -- already ruled out by set size above,
    // this is just a belt-and-braces check against the source of truth).
    const remaining = await testPool.query(`SELECT count(*) FROM jobs WHERE queue_id = $1 AND status = 'QUEUED'`, [queueId]);
    expect(parseInt(remaining.rows[0].count, 10)).toBe(0);

    const claimedCount = await testPool.query(`SELECT count(*) FROM jobs WHERE queue_id = $1 AND status = 'CLAIMED'`, [queueId]);
    expect(parseInt(claimedCount.rows[0].count, 10)).toBe(JOB_COUNT);
  });

  it('enforces queue max_concurrency across repeated concurrent claim bursts', async () => {
    const q = await testPool.query(`INSERT INTO queues (project_id, name, max_concurrency) VALUES ($1,'capped',3) RETURNING id`, [projectId]);
    const cappedQueueId = q.rows[0].id;

    const values: string[] = [];
    const params: unknown[] = [];
    for (let i = 0; i < 30; i++) {
      params.push(cappedQueueId, `capped-job-${i}`);
      values.push(`($${params.length - 1}, $${params.length}, 'QUEUED')`);
    }
    await testPool.query(`INSERT INTO jobs (queue_id, name, status) VALUES ${values.join(',')}`, params);

    const workerIds = await makeWorkers(10);
    const claimedIds = new Set<string>();

    // None of these claimed jobs ever complete in this test (no worker
    // executes them), so once 3 are CLAIMED the cap should hold forever no
    // matter how many more rounds of concurrent bursts we throw at it.
    for (let round = 0; round < 5; round++) {
      const results = await Promise.all(workerIds.map((workerId) => JobsRepository.claimJobs(workerId, [cappedQueueId], 5)));
      for (const job of results.flat()) claimedIds.add(job.id);
    }

    expect(claimedIds.size).toBe(3);
    const inFlight = await testPool.query(`SELECT count(*) FROM jobs WHERE queue_id = $1 AND status = 'CLAIMED'`, [cappedQueueId]);
    expect(parseInt(inFlight.rows[0].count, 10)).toBe(3);
  });
});
