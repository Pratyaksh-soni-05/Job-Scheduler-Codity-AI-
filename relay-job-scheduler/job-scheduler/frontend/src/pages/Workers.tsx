import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useProject } from '../lib/project';
import { PageHeader } from '../components/PageHeader';
import { StatusPill } from '../components/StatusPill';
import { EmptyState } from '../components/EmptyState';

export function Workers() {
  const { project } = useProject();
  const [workers, setWorkers] = useState<any[]>([]);

  useEffect(() => {
    if (!project) return;
    const load = () => api.listWorkers(project.id).then(({ data }) => setWorkers(data)).catch(() => {});
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [project]);

  if (!project) return null;

  return (
    <div className="p-8 max-w-5xl">
      <PageHeader title="Workers" subtitle={`${workers.filter((w) => w.is_alive).length} online · ${project.name}`} />
      {workers.length === 0 ? (
        <EmptyState
          title="No workers registered"
          body="Start one from your terminal: WORKER_PROJECT_ID=... npm run worker"
        />
      ) : (
        <div className="grid grid-cols-2 gap-4">
          {workers.map((w) => (
            <div key={w.id} className="border border-ink-line rounded-lg p-5 bg-ink-raised/30">
              <div className="flex items-center justify-between mb-3">
                <span className="font-data text-sm text-fog">{w.hostname}</span>
                <StatusPill status={w.is_alive ? 'ONLINE' : 'OFFLINE'} />
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs font-data text-graphite">
                <div>PID <span className="text-fog">{w.pid}</span></div>
                <div>Jobs <span className="text-signal">{w.current_job_count}/{w.concurrency}</span></div>
                <div>Queues <span className="text-fog">{(w.queues || []).join(', ') || '—'}</span></div>
                <div>Since <span className="text-fog">{new Date(w.started_at).toLocaleTimeString()}</span></div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
