import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useProject } from '../lib/project';
import { PageHeader } from '../components/PageHeader';
import { StatusPill } from '../components/StatusPill';
import { EmptyState } from '../components/EmptyState';

export function Queues() {
  const { project, projects, createProject, selectProject } = useProject();
  const [queues, setQueues] = useState<any[]>([]);
  const [showCreateProject, setShowCreateProject] = useState(false);
  const [showCreateQueue, setShowCreateQueue] = useState(false);

  async function loadQueues() {
    if (!project) return;
    const { data } = await api.listQueues(project.id);
    setQueues(data);
  }

  useEffect(() => { loadQueues(); }, [project]);

  if (!project) {
    return (
      <div className="p-8">
        <PageHeader title="Queues" />
        <EmptyState
          title="No project yet"
          body="A project holds your queues, workers, and jobs — like a namespace per app or team."
          action={<button onClick={() => setShowCreateProject(true)} className="rounded-md bg-signal text-ink font-semibold px-4 py-2 text-sm">Create a project</button>}
        />
        {showCreateProject && <CreateProjectModal onClose={() => setShowCreateProject(false)} onCreate={createProject} />}
      </div>
    );
  }

  return (
    <div className="p-8 max-w-5xl">
      <PageHeader
        title="Queues"
        subtitle={project.name}
        action={
          <div className="flex gap-2">
            {projects.length > 1 && (
              <select
                value={project.id}
                onChange={(e) => selectProject(projects.find((p) => p.id === e.target.value))}
                className="rounded-md bg-ink-raised border border-ink-line px-3 py-2 text-sm"
              >
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            )}
            <button onClick={() => setShowCreateQueue(true)} className="rounded-md bg-signal text-ink font-semibold px-4 py-2 text-sm">
              New queue
            </button>
          </div>
        }
      />

      {queues.length === 0 ? (
        <EmptyState title="No queues yet" body="Create one to start accepting jobs." action={
          <button onClick={() => setShowCreateQueue(true)} className="rounded-md bg-signal text-ink font-semibold px-4 py-2 text-sm">Create a queue</button>
        } />
      ) : (
        <div className="border border-ink-line rounded-lg overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-ink-raised text-graphite text-xs uppercase tracking-wider font-data">
              <tr>
                <th className="text-left px-4 py-3">Name</th>
                <th className="text-left px-4 py-3">State</th>
                <th className="text-right px-4 py-3">Queued</th>
                <th className="text-right px-4 py-3">Running</th>
                <th className="text-right px-4 py-3">Completed</th>
                <th className="text-right px-4 py-3">Dead</th>
                <th className="text-right px-4 py-3">Concurrency</th>
              </tr>
            </thead>
            <tbody className="font-data">
              {queues.map((q) => (
                <tr key={q.id} className="border-t border-ink-line hover:bg-ink-raised/40 transition-colors">
                  <td className="px-4 py-3">
                    <Link to={`/queues/${q.id}`} className="text-fog hover:text-signal font-medium">{q.name}</Link>
                  </td>
                  <td className="px-4 py-3"><StatusPill status={q.state} /></td>
                  <td className="px-4 py-3 text-right">{q.queued_count ?? 0}</td>
                  <td className="px-4 py-3 text-right text-signal">{q.running_count ?? 0}</td>
                  <td className="px-4 py-3 text-right text-ok">{q.completed_count ?? 0}</td>
                  <td className="px-4 py-3 text-right text-danger">{q.dead_count ?? 0}</td>
                  <td className="px-4 py-3 text-right text-graphite">{q.max_concurrency}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showCreateQueue && <CreateQueueModal projectId={project.id} onClose={() => setShowCreateQueue(false)} onCreated={loadQueues} />}
    </div>
  );
}

function CreateProjectModal({ onClose, onCreate }: { onClose: () => void; onCreate: (name: string, description?: string) => Promise<any> }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    await onCreate(name);
    setBusy(false);
    onClose();
  }
  return (
    <Modal onClose={onClose} title="New project">
      <form onSubmit={submit} className="space-y-4">
        <label className="block">
          <span className="block text-xs uppercase tracking-wider text-graphite mb-1.5 font-data">Name</span>
          <input required autoFocus value={name} onChange={(e) => setName(e.target.value)} className="w-full rounded-md bg-ink border border-ink-line px-3 py-2.5 focus:outline-none focus:border-signal" />
        </label>
        <button disabled={busy} className="w-full rounded-md bg-signal text-ink font-semibold py-2.5">{busy ? 'Creating…' : 'Create project'}</button>
      </form>
    </Modal>
  );
}

function CreateQueueModal({ projectId, onClose, onCreated }: { projectId: string; onClose: () => void; onCreated: () => void }) {
  const [name, setName] = useState('');
  const [maxConcurrency, setMaxConcurrency] = useState(10);
  const [maxRetries, setMaxRetries] = useState(3);
  const [retryStrategy, setRetryStrategy] = useState('EXPONENTIAL');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.createQueue(projectId, { name, maxConcurrency, maxRetries, retryStrategy });
      onCreated();
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal onClose={onClose} title="New queue">
      <form onSubmit={submit} className="space-y-4">
        <label className="block">
          <span className="block text-xs uppercase tracking-wider text-graphite mb-1.5 font-data">Name</span>
          <input required autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. emails" className="w-full rounded-md bg-ink border border-ink-line px-3 py-2.5 focus:outline-none focus:border-signal" />
        </label>
        <div className="grid grid-cols-2 gap-4">
          <label className="block">
            <span className="block text-xs uppercase tracking-wider text-graphite mb-1.5 font-data">Max concurrency</span>
            <input type="number" min={1} value={maxConcurrency} onChange={(e) => setMaxConcurrency(Number(e.target.value))} className="w-full rounded-md bg-ink border border-ink-line px-3 py-2.5 focus:outline-none focus:border-signal font-data" />
          </label>
          <label className="block">
            <span className="block text-xs uppercase tracking-wider text-graphite mb-1.5 font-data">Max retries</span>
            <input type="number" min={0} value={maxRetries} onChange={(e) => setMaxRetries(Number(e.target.value))} className="w-full rounded-md bg-ink border border-ink-line px-3 py-2.5 focus:outline-none focus:border-signal font-data" />
          </label>
        </div>
        <label className="block">
          <span className="block text-xs uppercase tracking-wider text-graphite mb-1.5 font-data">Retry strategy</span>
          <select value={retryStrategy} onChange={(e) => setRetryStrategy(e.target.value)} className="w-full rounded-md bg-ink border border-ink-line px-3 py-2.5 focus:outline-none focus:border-signal">
            <option value="NONE">None</option>
            <option value="FIXED">Fixed</option>
            <option value="LINEAR">Linear</option>
            <option value="EXPONENTIAL">Exponential backoff</option>
          </select>
        </label>
        <button disabled={busy} className="w-full rounded-md bg-signal text-ink font-semibold py-2.5">{busy ? 'Creating…' : 'Create queue'}</button>
      </form>
    </Modal>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 px-4" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md border border-ink-line bg-ink-raised rounded-lg p-6">
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-lg font-semibold text-fog">{title}</h2>
          <button onClick={onClose} className="text-graphite hover:text-fog">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}
