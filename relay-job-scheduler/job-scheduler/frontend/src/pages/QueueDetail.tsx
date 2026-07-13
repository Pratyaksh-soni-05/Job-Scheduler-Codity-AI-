import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useProject } from '../lib/project';
import { PageHeader } from '../components/PageHeader';
import { StatusPill } from '../components/StatusPill';
import { EmptyState } from '../components/EmptyState';
import { Modal } from './Queues';

const STATUSES = ['', 'QUEUED', 'SCHEDULED', 'CLAIMED', 'RUNNING', 'COMPLETED', 'FAILED', 'DEAD', 'CANCELLED'];

export function QueueDetail() {
  const { queueId } = useParams();
  const { project } = useProject();
  const [jobs, setJobs] = useState<any[]>([]);
  const [status, setStatus] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [selected, setSelected] = useState<any | null>(null);

  async function load() {
    if (!project || !queueId) return;
    const { data } = await api.listJobs(project.id, queueId, { status: status || undefined, limit: '50' });
    setJobs(data);
  }

  useEffect(() => {
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, queueId, status]);

  if (!project || !queueId) return null;

  return (
    <div className="p-8 max-w-6xl">
      <PageHeader
        title="Jobs"
        subtitle={`queue · ${queueId.slice(0, 8)}`}
        action={
          <div className="flex gap-2 items-center">
            <select value={status} onChange={(e) => setStatus(e.target.value)} className="rounded-md bg-ink-raised border border-ink-line px-3 py-2 text-sm font-data">
              {STATUSES.map((s) => <option key={s} value={s}>{s || 'All statuses'}</option>)}
            </select>
            <button onClick={() => setShowCreate(true)} className="rounded-md bg-signal text-ink font-semibold px-4 py-2 text-sm">
              New job
            </button>
          </div>
        }
      />

      {jobs.length === 0 ? (
        <EmptyState title="No jobs" body="Nothing matches this filter yet." />
      ) : (
        <div className="border border-ink-line rounded-lg overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-ink-raised text-graphite text-xs uppercase tracking-wider font-data">
              <tr>
                <th className="text-left px-4 py-3">Name</th>
                <th className="text-left px-4 py-3">Status</th>
                <th className="text-left px-4 py-3">Type</th>
                <th className="text-right px-4 py-3">Attempt</th>
                <th className="text-left px-4 py-3">Run at</th>
                <th className="text-left px-4 py-3">Error</th>
              </tr>
            </thead>
            <tbody className="font-data">
              {jobs.map((j) => (
                <tr key={j.id} onClick={() => setSelected(j)} className="border-t border-ink-line hover:bg-ink-raised/40 transition-colors cursor-pointer">
                  <td className="px-4 py-3 text-fog">{j.name}</td>
                  <td className="px-4 py-3"><StatusPill status={j.status} /></td>
                  <td className="px-4 py-3 text-graphite">{j.job_type}</td>
                  <td className="px-4 py-3 text-right text-graphite">{j.attempt_count}/{j.max_retries}</td>
                  <td className="px-4 py-3 text-graphite">{new Date(j.run_at).toLocaleString()}</td>
                  <td className="px-4 py-3 text-danger truncate max-w-xs">{j.last_error ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showCreate && (
        <CreateJobModal projectId={project.id} queueId={queueId} onClose={() => setShowCreate(false)} onCreated={load} />
      )}
      {selected && (
        <JobDetailModal projectId={project.id} queueId={queueId} job={selected} onClose={() => setSelected(null)} onChanged={load} />
      )}
    </div>
  );
}

function CreateJobModal({ projectId, queueId, onClose, onCreated }: { projectId: string; queueId: string; onClose: () => void; onCreated: () => void }) {
  const [name, setName] = useState('send-email');
  const [jobType, setJobType] = useState('IMMEDIATE');
  const [payload, setPayload] = useState('{\n  "to": "user@example.com"\n}');
  const [delaySeconds, setDelaySeconds] = useState(30);
  const [cronExpression, setCronExpression] = useState('*/5 * * * *');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const parsedPayload = JSON.parse(payload || '{}');
      const body: Record<string, unknown> = { name, jobType, payload: parsedPayload };
      if (jobType === 'DELAYED') body.delaySeconds = delaySeconds;
      if (jobType === 'RECURRING') body.cronExpression = cronExpression;
      await api.createJob(projectId, queueId, body);
      onCreated();
      onClose();
    } catch (err: any) {
      setError(err.message ?? 'Invalid payload JSON');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="New job" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <label className="block">
          <span className="block text-xs uppercase tracking-wider text-graphite mb-1.5 font-data">Handler name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="send-email, generate-report, flaky-demo…"
            className="w-full rounded-md bg-ink border border-ink-line px-3 py-2.5 focus:outline-none focus:border-signal font-data" />
        </label>
        <label className="block">
          <span className="block text-xs uppercase tracking-wider text-graphite mb-1.5 font-data">Type</span>
          <select value={jobType} onChange={(e) => setJobType(e.target.value)} className="w-full rounded-md bg-ink border border-ink-line px-3 py-2.5 focus:outline-none focus:border-signal">
            <option value="IMMEDIATE">Immediate</option>
            <option value="DELAYED">Delayed</option>
            <option value="RECURRING">Recurring (cron)</option>
          </select>
        </label>
        {jobType === 'DELAYED' && (
          <label className="block">
            <span className="block text-xs uppercase tracking-wider text-graphite mb-1.5 font-data">Delay (seconds)</span>
            <input type="number" value={delaySeconds} onChange={(e) => setDelaySeconds(Number(e.target.value))} className="w-full rounded-md bg-ink border border-ink-line px-3 py-2.5 focus:outline-none focus:border-signal font-data" />
          </label>
        )}
        {jobType === 'RECURRING' && (
          <label className="block">
            <span className="block text-xs uppercase tracking-wider text-graphite mb-1.5 font-data">Cron expression</span>
            <input value={cronExpression} onChange={(e) => setCronExpression(e.target.value)} className="w-full rounded-md bg-ink border border-ink-line px-3 py-2.5 focus:outline-none focus:border-signal font-data" />
          </label>
        )}
        <label className="block">
          <span className="block text-xs uppercase tracking-wider text-graphite mb-1.5 font-data">Payload (JSON)</span>
          <textarea value={payload} onChange={(e) => setPayload(e.target.value)} rows={4}
            className="w-full rounded-md bg-ink border border-ink-line px-3 py-2.5 focus:outline-none focus:border-signal font-data text-sm" />
        </label>
        {error && <p className="text-danger text-sm font-data">{error}</p>}
        <button disabled={busy} className="w-full rounded-md bg-signal text-ink font-semibold py-2.5">{busy ? 'Submitting…' : 'Submit job'}</button>
      </form>
    </Modal>
  );
}

function JobDetailModal({ projectId, queueId, job, onClose, onChanged }: { projectId: string; queueId: string; job: any; onClose: () => void; onChanged: () => void }) {
  const [detail, setDetail] = useState<any | null>(null);
  useEffect(() => { api.getJob(projectId, queueId, job.id).then(setDetail); }, [job.id]);

  async function retry() {
    await api.retryJob(projectId, queueId, job.id);
    onChanged();
    onClose();
  }
  async function cancel() {
    await api.cancelJob(projectId, queueId, job.id);
    onChanged();
    onClose();
  }

  return (
    <Modal title={job.name} onClose={onClose}>
      <div className="space-y-4 text-sm">
        <div className="flex items-center gap-2"><StatusPill status={job.status} /> <span className="text-graphite font-data text-xs">id: {job.id}</span></div>
        {detail?.executions?.length > 0 && (
          <div>
            <h4 className="text-xs uppercase tracking-wider text-graphite mb-2 font-data">Attempts</h4>
            <div className="space-y-2">
              {detail.executions.map((ex: any) => (
                <div key={ex.id} className="border border-ink-line rounded p-2 font-data text-xs flex justify-between">
                  <span>#{ex.attempt_number} — {ex.result ?? 'in progress'}</span>
                  <span className="text-graphite">{ex.duration_ms ? `${ex.duration_ms}ms` : ''}</span>
                </div>
              ))}
            </div>
          </div>
        )}
        {job.last_error && (
          <div>
            <h4 className="text-xs uppercase tracking-wider text-graphite mb-1 font-data">Last error</h4>
            <p className="text-danger font-data text-xs">{job.last_error}</p>
          </div>
        )}
        <div className="flex gap-2 pt-2">
          {['FAILED', 'DEAD', 'CANCELLED'].includes(job.status) && (
            <button onClick={retry} className="rounded-md bg-signal text-ink font-semibold px-4 py-2 text-sm">Retry now</button>
          )}
          {['PENDING', 'SCHEDULED', 'QUEUED'].includes(job.status) && (
            <button onClick={cancel} className="rounded-md border border-ink-line text-graphite hover:text-fog px-4 py-2 text-sm">Cancel</button>
          )}
        </div>
      </div>
    </Modal>
  );
}
