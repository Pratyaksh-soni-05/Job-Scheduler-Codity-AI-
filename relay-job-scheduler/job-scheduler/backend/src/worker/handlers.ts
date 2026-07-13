/**
 * Job handler registry. A "handler" is just an async function that takes
 * the job payload and returns a JSON-serializable result (or throws to
 * signal failure, which the executor turns into a retry/DLQ decision).
 *
 * In a real deployment, each queue/job "name" maps to actual business
 * logic (send an email, render a report, call a webhook...). This file is
 * intentionally the *only* place task-specific code lives -- everything
 * else in worker/ is generic execution machinery that doesn't know or care
 * what a job actually does.
 */
export type JobHandler = (payload: Record<string, unknown>) => Promise<unknown>;

const registry = new Map<string, JobHandler>();

export function registerHandler(name: string, handler: JobHandler) {
  registry.set(name, handler);
}

export function resolveHandler(name: string): JobHandler {
  return registry.get(name) ?? registry.get('default')!;
}

// ---- Example handlers, so the project runs end-to-end out of the box ----
registerHandler('send-email', async (payload) => {
  await sleep(150 + Math.random() * 200);
  if (!payload.to) throw new Error('Missing "to" address in payload');
  return { sent: true, to: payload.to, subject: payload.subject ?? '(no subject)' };
});

registerHandler('generate-report', async (payload) => {
  await sleep(400 + Math.random() * 600);
  return { reportId: `rpt_${Date.now()}`, rows: payload.rows ?? 0 };
});

registerHandler('http-webhook', async (payload) => {
  if (!payload.url) throw new Error('Missing "url" in payload');
  await sleep(100);
  return { delivered: true, url: payload.url };
});

registerHandler('flaky-demo', async () => {
  // Deliberately fails ~50% of the time -- useful for exercising the
  // retry/backoff/DLQ path when demoing the system.
  await sleep(100);
  if (Math.random() < 0.5) throw new Error('Simulated transient failure');
  return { ok: true };
});

registerHandler('default', async (payload) => {
  await sleep(50);
  return { echoed: payload };
});

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
