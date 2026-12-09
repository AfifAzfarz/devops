import apiClient from './client';

export interface HiringRequest {
  id: number;
  requestNumber: string;
  publicId: string;
  title: string;
  division: string;
  status: string;
  headcount: number;
  justification: string;
  gradeCode: string | null;
  gradeLevel: number | null;
  salaryMin: string | number | null;
  salaryMax: string | number | null;
  publishedDescriptionHtml: string | null;
  closingDate: string | null;
  approvedAt: string | null;
  publishedAt: string | null;
  requester?: { id: number; name: string };
  position?: { id: number; name: string; gradeCode: string | null; jobDescriptionHtml?: string | null } | null;
  jobTitle?: { id: number; name: string } | null;
  _count?: { applications: number };
  createdAt: string;
}

export interface HiringApplication {
  id: number;
  applicationNumber: string;
  publicId: string;
  hiringRequestId: number;
  email: string;
  contactName: string;
  contactPhone: string | null;
  resumeOriginalName: string;
  expectedSalary: string | number;
  earliestStartDate: string;
  status: string;
  hiredAt: string | null;
  hiringRequest?: { id: number; title: string; requestNumber: string };
  user?: { id: number; name: string } | null;
  createdAt: string;
}

/** Staff API for hiring. Returns the unwrapped `data` payload in each call. */
export const hiringApi = {
  listRequests: () => apiClient.get<{ data: HiringRequest[] }>('/hr/hiring/requests').then((r) => r.data.data),
  getRequest: (id: number) => apiClient.get<{ data: HiringRequest }>(`/hr/hiring/requests/${id}`).then((r) => r.data.data),
  createRequest: (payload: Record<string, unknown>) =>
    apiClient.post<{ data: HiringRequest }>('/hr/hiring/requests', payload).then((r) => r.data.data),
  updateRequest: (id: number, payload: Record<string, unknown>) =>
    apiClient.put<{ data: HiringRequest }>(`/hr/hiring/requests/${id}`, payload).then((r) => r.data.data),
  submit: (id: number) => apiClient.post<{ data: HiringRequest }>(`/hr/hiring/requests/${id}/submit`).then((r) => r.data.data),
  withdraw: (id: number) => apiClient.post<{ data: HiringRequest }>(`/hr/hiring/requests/${id}/withdraw`).then((r) => r.data.data),
  prepare: (id: number, payload: Record<string, unknown>) =>
    apiClient.put<{ data: HiringRequest }>(`/hr/hiring/requests/${id}/prepare`, payload).then((r) => r.data.data),
  publish: (id: number) => apiClient.post<{ data: HiringRequest }>(`/hr/hiring/requests/${id}/publish`).then((r) => r.data.data),
  close: (id: number) => apiClient.post<{ data: HiringRequest }>(`/hr/hiring/requests/${id}/close`).then((r) => r.data.data),
  listApplications: () => apiClient.get<{ data: HiringApplication[] }>('/hr/hiring/applications').then((r) => r.data.data),
  applicationStatus: (id: number, status: string) =>
    apiClient.post<{ data: HiringApplication }>(`/hr/hiring/applications/${id}/status`, { status }).then((r) => r.data.data),
  hire: (id: number) =>
    apiClient
      .post<{ data: { userId: number; employeeId: string; mustChangePassword: boolean } }>(
        `/hr/hiring/applications/${id}/hire`
      )
      .then((r) => r.data.data),
  resumeUrl: (id: number) => `/api/hr/hiring/applications/${id}/resume`,
};
