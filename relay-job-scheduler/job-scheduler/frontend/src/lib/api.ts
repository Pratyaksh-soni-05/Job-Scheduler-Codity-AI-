const API_BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:4000/api';

class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function getToken() {
  return localStorage.getItem('relay_token');
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });

  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));

  if (!res.ok) {
    throw new ApiError(res.status, body?.error?.code ?? 'UNKNOWN', body?.error?.message ?? 'Request failed', body?.error?.details);
  }
  return body as T;
}

export const api = {
  register: (data: { organizationName: string; name: string; email: string; password: string }) =>
    request<{ token: string; user: any; organization: any }>('/auth/register', { method: 'POST', body: JSON.stringify(data) }),
  login: (data: { email: string; password: string }) =>
    request<{ token: string; user: any; organization: any }>('/auth/login', { method: 'POST', body: JSON.stringify(data) }),

  listProjects: () => request<{ data: any[] }>('/projects'),
  createProject: (data: { name: string; description?: string }) =>
    request<any>('/projects', { method: 'POST', body: JSON.stringify(data) }),

  listQueues: (projectId: string) => request<{ data: any[] }>(`/projects/${projectId}/queues`),
  createQueue: (projectId: string, data: Record<string, unknown>) =>
    request<any>(`/projects/${projectId}/queues`, { method: 'POST', body: JSON.stringify(data) }),
  pauseQueue: (projectId: string, queueId: string) =>
    request<any>(`/projects/${projectId}/queues/${queueId}/pause`, { method: 'POST' }),
  resumeQueue: (projectId: string, queueId: string) =>
    request<any>(`/projects/${projectId}/queues/${queueId}/resume`, { method: 'POST' }),

  listJobs: (projectId: string, queueId: string, params: Record<string, string | undefined> = {}) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]).toString();
    return request<{ data: any[]; pagination: any }>(`/projects/${projectId}/queues/${queueId}/jobs${qs ? `?${qs}` : ''}`);
  },
  createJob: (projectId: string, queueId: string, data: Record<string, unknown>) =>
    request<any>(`/projects/${projectId}/queues/${queueId}/jobs`, { method: 'POST', body: JSON.stringify(data) }),
  getJob: (projectId: string, queueId: string, jobId: string) =>
    request<any>(`/projects/${projectId}/queues/${queueId}/jobs/${jobId}`),
  retryJob: (projectId: string, queueId: string, jobId: string) =>
    request<any>(`/projects/${projectId}/queues/${queueId}/jobs/${jobId}/retry`, { method: 'POST' }),
  cancelJob: (projectId: string, queueId: string, jobId: string) =>
    request<any>(`/projects/${projectId}/queues/${queueId}/jobs/${jobId}/cancel`, { method: 'POST' }),

  listWorkers: (projectId: string) => request<{ data: any[] }>(`/projects/${projectId}/workers`),
  overview: (projectId: string) => request<any>(`/projects/${projectId}/dashboard/overview`),
  deadLetter: (projectId: string) => request<{ data: any[]; pagination: any }>(`/projects/${projectId}/dashboard/dead-letter`),
};

export { getToken, ApiError };
export function setToken(token: string | null) {
  if (token) localStorage.setItem('relay_token', token);
  else localStorage.removeItem('relay_token');
}
