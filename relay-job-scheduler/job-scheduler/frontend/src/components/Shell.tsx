import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';

const NAV = [
  { to: '/', label: 'Overview', end: true },
  { to: '/queues', label: 'Queues' },
  { to: '/workers', label: 'Workers' },
  { to: '/dead-letter', label: 'Dead Letter' },
];

export function Shell() {
  const { user, organization, logout } = useAuth();
  const navigate = useNavigate();

  return (
    <div className="min-h-screen flex">
      <aside className="w-60 shrink-0 border-r border-ink-line bg-ink-raised/40 flex flex-col">
        <div className="px-5 py-6 border-b border-ink-line">
          <div className="flex items-baseline gap-2">
            <span className="text-xl font-semibold tracking-tight">Relay</span>
            <span className="h-1.5 w-1.5 rounded-full bg-signal pulse-live" />
          </div>
          <div className="text-xs text-graphite font-data mt-1 truncate">{organization?.name}</div>
        </div>
        <nav className="flex-1 py-4">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `block px-5 py-2.5 text-sm border-l-2 transition-colors ${
                  isActive
                    ? 'border-signal text-signal bg-ink-line/40'
                    : 'border-transparent text-graphite hover:text-fog hover:bg-ink-line/20'
                }`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="px-5 py-4 border-t border-ink-line text-xs">
          <div className="text-fog font-medium truncate">{user?.name}</div>
          <div className="text-graphite font-data truncate mb-3">{user?.email}</div>
          <button
            onClick={() => { logout(); navigate('/login'); }}
            className="text-graphite hover:text-signal transition-colors"
          >
            Sign out
          </button>
        </div>
      </aside>
      <main className="flex-1 overflow-y-auto">
        <Outlet />
      </main>
    </div>
  );
}
