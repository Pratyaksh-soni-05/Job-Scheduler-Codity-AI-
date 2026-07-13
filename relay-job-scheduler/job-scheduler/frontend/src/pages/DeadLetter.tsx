import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useProject } from '../lib/project';
import { PageHeader } from '../components/PageHeader';
import { EmptyState } from '../components/EmptyState';

export function DeadLetter() {
  const { project } = useProject();
  const [rows, setRows] = useState<any[]>([]);

  useEffect(() => {
    if (!project) return;
    api.deadLetter(project.id).then(({ data }) => setRows(data)).catch(() => {});
  }, [project]);

  if (!project) return null;

  return (
    <div className="p-8 max-w-5xl">
      <PageHeader title="Dead Letter Queue" subtitle="Jobs that exhausted every retry" />
      {rows.length === 0 ? (
        <EmptyState title="Nothing here" body="Jobs land here once they've failed past their max retry count." />
      ) : (
        <div className="border border-ink-line rounded-lg overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-ink-raised text-graphite text-xs uppercase tracking-wider font-data">
              <tr>
                <th className="text-left px-4 py-3">Job</th>
                <th className="text-left px-4 py-3">Queue</th>
                <th className="text-right px-4 py-3">Attempts</th>
                <th className="text-left px-4 py-3">Final error</th>
                <th className="text-left px-4 py-3">Moved at</th>
              </tr>
            </thead>
            <tbody className="font-data">
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-ink-line">
                  <td className="px-4 py-3 text-fog">{r.job_name}</td>
                  <td className="px-4 py-3 text-graphite">{r.queue_name}</td>
                  <td className="px-4 py-3 text-right text-danger">{r.attempt_count}</td>
                  <td className="px-4 py-3 text-danger truncate max-w-xs">{r.final_error}</td>
                  <td className="px-4 py-3 text-graphite">{new Date(r.moved_at).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
