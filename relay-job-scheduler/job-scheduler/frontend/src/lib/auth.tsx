import { createContext, useContext, useState } from 'react';
import type { ReactNode } from 'react';
import { api, setToken, getToken } from './api';

interface AuthState {
  user: any;
  organization: any;
  login: (email: string, password: string) => Promise<void>;
  register: (organizationName: string, name: string, email: string, password: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<any>(() => {
    const raw = localStorage.getItem('relay_user');
    return raw ? JSON.parse(raw) : null;
  });
  const [organization, setOrganization] = useState<any>(() => {
    const raw = localStorage.getItem('relay_org');
    return raw ? JSON.parse(raw) : null;
  });

  function persist(res: { token: string; user: any; organization: any }) {
    setToken(res.token);
    localStorage.setItem('relay_user', JSON.stringify(res.user));
    localStorage.setItem('relay_org', JSON.stringify(res.organization));
    setUser(res.user);
    setOrganization(res.organization);
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        organization,
        login: async (email, password) => persist(await api.login({ email, password })),
        register: async (organizationName, name, email, password) =>
          persist(await api.register({ organizationName, name, email, password })),
        logout: () => {
          setToken(null);
          localStorage.removeItem('relay_user');
          localStorage.removeItem('relay_org');
          setUser(null);
          setOrganization(null);
        },
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

export function isAuthed() {
  return !!getToken();
}
