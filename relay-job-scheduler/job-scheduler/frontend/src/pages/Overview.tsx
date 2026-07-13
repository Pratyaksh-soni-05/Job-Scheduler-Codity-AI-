import { useEffect, useState } from 'react';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { api } from '../lib/api';
import { useProject } from '../lib/project';
import { PageHeader } from '../components/PageHeader';
import { StatusPill } from '../components/StatusPill';
import { EmptyState } from '../components/EmptyState';

export function Overview() {
  const { project } = useProject();
  const [data, setData] = useState<any | null>(null);

  useEffect(() => {
    if (!project) return;
    const load = () => api.overview(project.id).then(setData).catch(() => {});
    load();
    const t = setInterval(load, 5000); // poll -- good enough for an ops dashboard, no WS needed
    return () => clearInterval(t);
  }, [project]);

  if (!project) return <EmptyState title="No project yet" body="Create a project from the Queues tab to get started." />;
  if (!data) return <div className="p-8 text-graphite font-data text-sm">Loading signal…</div>;

  const totalQueued = data.queues.reduce((s: number, q: any) => s + Number(q.queued_count || 0), 0);
  const totalRunning = data.queues.reduce((s: number, q: any) => s + Number(q.running_count || 0), 0);
  const totalCompleted = data.queues.reduce((s: number, q: any) => s + Number(q.completed_count || 0), 0);
  const totalDead = data.queues.reduce((s: number, q: any) => s + Number(q.dead_count || 0), 0);

  const chartData = data.throughput.map((t: any) => ({
    time: new Date(t.bucket).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    completed: Number(t.completed),
    failed: Number(t.failed),
  }));

  return (
    <div className="p-8 max-w-6xl">
      <PageHeader title="Overview" subtitle={project.name} />

      <div className="grid grid-cols-4 gap-4 mb-8">
        <Metric label="Queued" value={totalQueued} accent="text-fog" />
        <Metric label="In flight" value={totalRunning} accent="text-signal" live />
        <Metric label="Completed (24h)" value={totalCompleted} accent="text-ok" />
        <Metric label="Dead lettered" value={totalDead} accent="text-danger" />
      </div>

      <div className="border border-ink-line rounded-lg p-5 mb-8 bg-ink-raised/30">
        <h3 className="text-sm font-data uppercase tracking-wider text-graphite mb-4">Throughput — last 24h</h3>
        {chartData.length === 0 ? (
          <p className="text-graphite text-sm py-8 text-center">No completed jobs in the last 24 hours yet.</p>
        ) : (
          <ResponsiveContainer width="100%" height={220}>
            <AreaChart data={chartData}>
              <defs>
                <linearGradient id="completedGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#5fb896" stopOpacity={0.35} />
                  <stop offset="100%" stopColor="#5fb896" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="failedGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#d9654f" stopOpacity={0.35} />
                  <stop offset="100%" stopColor="#d9654f" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="#232b31" vertical={false} />
              <XAxis dataKey="time" stroke="#7d8a91" fontSize={11} tickLine={false} axisLine={{ stroke: '#232b31' }} />
              <YAxis stroke="#7d8a91" fontSize={11} tickLine={false} axisLine={false} allowDecimals={false} />
              <Tooltip contentStyle={{ background: '#161d22', border: '1px solid #232b31', borderRadius: 6, fontSize: 12 }} />
              <Area type="monotone" dataKey="completed" stroke="#5fb896" fill="url(#completedGrad)" strokeWidth={2} />
              <Area type="monotone" dataKey="failed" stroke="#d9654f" fill="url(#failedGrad)" strokeWidth={2} />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>

      <div className="grid grid-cols-2 gap-6">
        <div className="border border-ink-line rounded-lg p-5 bg-ink-raised/30">
          <h3 className="text-sm font-data uppercase tracking-wider text-graphite mb-4">Queues</h3>
          <div className="space-y-3">
            {data.queues.map((q: any) => (
              <div key={q.id} className="flex items-center justify-between text-sm">
                <div className="flex items-center gap-2">
                  <StatusPill status={q.state} />
                  <span className="text-fog">{q.name}</span>
                </div>
                <span className="font-data text-graphite text-xs">
                  {q.running_count} running · {q.queued_count} queued
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="border border-ink-line rounded-lg p-5 bg-ink-raised/30">
          <h3 className="text-sm font-data uppercase tracking-wider text-graphite mb-4">Recent failures</h3>
          {data.recentFailures.length === 0 ? (
            <p className="text-graphite text-sm">Nothing's failed recently. Clean signal.</p>
          ) : (
            <div className="space-y-3">
              {data.recentFailures.map((f: any) => (
                <div key={f.id} className="text-sm border-l-2 border-danger pl-3">
                  <div className="text-fog">{f.name} <span className="text-graphite font-data text-xs">· {f.queue_name}</span></div>
                  <div className="text-graphite text-xs font-data truncate">{f.last_error}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Metric({ label, value, accent, live }: { label: string; value: number; accent: string; live?: boolean }) {
  return (
    <div className="border border-ink-line rounded-lg p-4 bg-ink-raised/30">
      <div className="flex items-center gap-1.5 text-xs uppercase tracking-wider text-graphite mb-2 font-data">
        {live && <span className="h-1.5 w-1.5 rounded-full bg-signal pulse-live" />}
        {label}
      </div>
      <div className={`text-3xl font-semibold font-data ${accent}`}>{value}</div>
    </div>
  );
}
