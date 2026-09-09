import { aiFetch } from '@/lib/aiAuth';

export interface RegistryEdge {
  id: string;
  project_id?: string;
  project_key?: string;
  project_name?: string;
  edge_key: string;
  name: string;
  edge_model: string;
  serial_number?: string;
  device_type: string;
  status: string;
  access_status: 'active' | 'disabled';
  assigned_at?: string;
  last_heartbeat_at?: string;
  platform?: string;
  app_version?: string;
  cameras?: Array<{ id: string; camera_key: string; enabled: boolean; status?: string }>;
}

interface Envelope<T> { data: T; token?: string }

async function request<T>(path: string, options?: { method?: string; body?: unknown }): Promise<T> {
  const response = await aiFetch(path, options);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body?.detail || body?.title || body?.error || 'Request failed');
  return body as T;
}

export const edgeRegistryApi = {
  async list(): Promise<RegistryEdge[]> {
    const body = await request<Envelope<RegistryEdge[]>>('/admin/edges?limit=500');
    return Array.isArray(body.data) ? body.data : [];
  },
  async register(input: { edge_key: string; name: string; edge_model: string; serial_number: string; device_type: string; project_key?: string }) {
    return request<Envelope<RegistryEdge>>('/admin/edges', { method: 'POST', body: input });
  },
  assign(edgeKey: string, projectKey: string) {
    return request(`/admin/edges/${encodeURIComponent(edgeKey)}/assignment`, { method: 'PUT', body: { project_key: projectKey } });
  },
  unassign(edgeKey: string) {
    return request(`/admin/edges/${encodeURIComponent(edgeKey)}/assignment`, { method: 'DELETE' });
  },
  setAccess(edgeKey: string, accessStatus: 'active' | 'disabled') {
    return request(`/admin/edges/${encodeURIComponent(edgeKey)}/access`, { method: 'PATCH', body: { access_status: accessStatus } });
  },
  rotateToken(edgeKey: string) {
    return request<Envelope<RegistryEdge>>(`/admin/edges/${encodeURIComponent(edgeKey)}/rotate-token`, { method: 'POST' });
  },
  remove(edgeKey: string) {
    return request(`/admin/edges/${encodeURIComponent(edgeKey)}`, { method: 'DELETE' });
  },
};
