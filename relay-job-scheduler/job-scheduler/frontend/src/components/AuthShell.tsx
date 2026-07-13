import type { ReactNode } from 'react';

export function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="min-h-screen flex items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="flex items-baseline gap-2 mb-8 justify-center">
          <span className="text-2xl font-semibold tracking-tight">Relay</span>
          <span className="h-2 w-2 rounded-full bg-signal pulse-live" />
        </div>
        <div className="border border-ink-line bg-ink-raised/60 rounded-lg p-8">
          <h1 className="text-lg font-semibold text-fog mb-1">{title}</h1>
          <p className="text-sm text-graphite mb-6">{subtitle}</p>
          {children}
        </div>
      </div>
    </div>
  );
}
