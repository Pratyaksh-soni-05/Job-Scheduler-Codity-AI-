import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { api } from './api';

interface ProjectState {
  project: any | null;
  projects: any[];
  loading: boolean;
  selectProject: (p: any) => void;
  createProject: (name: string, description?: string) => Promise<any>;
  refresh: () => Promise<void>;
}

const ProjectContext = createContext<ProjectState | null>(null);

export function ProjectProvider({ children }: { children: ReactNode }) {
  const [projects, setProjects] = useState<any[]>([]);
  const [project, setProject] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);

  async function refresh() {
    setLoading(true);
    try {
      const { data } = await api.listProjects();
      setProjects(data);
      const storedId = localStorage.getItem('relay_project_id');
      const match = data.find((p) => p.id === storedId);
      setProject(match ?? data[0] ?? null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { refresh(); }, []);

  return (
    <ProjectContext.Provider
      value={{
        project,
        projects,
        loading,
        selectProject: (p) => { setProject(p); localStorage.setItem('relay_project_id', p.id); },
        createProject: async (name, description) => {
          const p = await api.createProject({ name, description });
          await refresh();
          localStorage.setItem('relay_project_id', p.id);
          setProject(p);
          return p;
        },
        refresh,
      }}
    >
      {children}
    </ProjectContext.Provider>
  );
}

export function useProject() {
  const ctx = useContext(ProjectContext);
  if (!ctx) throw new Error('useProject must be used within ProjectProvider');
  return ctx;
}
