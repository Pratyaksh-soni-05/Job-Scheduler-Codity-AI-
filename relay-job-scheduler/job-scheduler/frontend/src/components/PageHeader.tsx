export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: React.ReactNode }) {
  return (
    <div className="flex items-end justify-between mb-8">
      <div>
        <h1 className="text-2xl font-semibold text-fog tracking-tight">{title}</h1>
        {subtitle && <p className="text-sm text-graphite font-data mt-1">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}
