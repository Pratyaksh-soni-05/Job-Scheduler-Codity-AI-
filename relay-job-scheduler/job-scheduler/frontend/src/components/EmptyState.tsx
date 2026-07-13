export function EmptyState({ title, body, action }: { title: string; body: string; action?: React.ReactNode }) {
  return (
    <div className="p-16 text-center max-w-md mx-auto">
      <h2 className="text-lg font-semibold text-fog mb-2">{title}</h2>
      <p className="text-sm text-graphite mb-6">{body}</p>
      {action}
    </div>
  );
}
