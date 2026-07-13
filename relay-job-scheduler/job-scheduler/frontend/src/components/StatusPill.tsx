const COLORS: Record<string, string> = {
  QUEUED: 'text-fog border-ink-line bg-ink-raised',
  PENDING: 'text-fog border-ink-line bg-ink-raised',
  SCHEDULED: 'text-graphite border-ink-line bg-ink-raised',
  CLAIMED: 'text-signal border-signal-dim bg-ink-raised',
  RUNNING: 'text-signal border-signal-dim bg-ink-raised',
  COMPLETED: 'text-ok border-ok bg-ink-raised',
  FAILED: 'text-warn border-warn bg-ink-raised',
  CANCELLED: 'text-graphite border-ink-line bg-ink-raised',
  DEAD: 'text-danger border-danger bg-ink-raised',
  ACTIVE: 'text-ok border-ok bg-ink-raised',
  PAUSED: 'text-warn border-warn bg-ink-raised',
  ONLINE: 'text-ok border-ok bg-ink-raised',
  OFFLINE: 'text-graphite border-ink-line bg-ink-raised',
  DRAINING: 'text-warn border-warn bg-ink-raised',
};

const LIVE = new Set(['RUNNING', 'CLAIMED', 'ACTIVE', 'ONLINE']);

export function StatusPill({ status }: { status: string }) {
  const cls = COLORS[status] ?? 'text-graphite border-ink-line bg-ink-raised';
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-data uppercase tracking-wider ${cls}`}>
      {LIVE.has(status) && <span className="h-1.5 w-1.5 rounded-full bg-current pulse-live" />}
      {status}
    </span>
  );
}
