import apiClient from './client';

/**
 * Anonymous client for the public careers portal. No staff JWT is attached and
 * no 401 may bounce an applicant to the staff login page. The opaque session
 * token lives in sessionStorage so it dies with the tab on shared machines.
 */
const TOKEN_KEY = 'careers_token';

export function getCareersToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setCareersToken(token: string): void {
  try {
    sessionStorage.setItem(TOKEN_KEY, token);
  } catch {
    /* blocked storage — requests this session simply stay anonymous */
  }
}

export function clearCareersToken(): void {
  try {
    sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

export interface CareersConfig {
  enabled: boolean;
  subdomain: string;
  turnstileSiteKey: string;
}

export interface CareersJob {
  publicId: string;
  title: string;
  gradeCode: string | null;
  gradeLevel: number | null;
  division: string;
  headcount: number;
  descriptionHtml: string | null;
  closingDate: string | null;
  publishedAt: string | null;
}

const anonymous = (): Record<string, unknown> => ({ skipAuthRedirect: true, suppressErrorToast: true });

async function request<T>(url: string, body?: unknown): Promise<T> {
  const res = await apiClient.post<{ data?: T; message?: string }>(
    url,
    body,
    anonymous()
  );
  return (res.data.data ?? (res.data as unknown)) as T;
}

export const careersApi = {
  config: () => apiClient.get<{ data: CareersConfig }>('/careers/config', anonymous()).then((r) => r.data.data),
  listJobs: () => apiClient.get<{ data: CareersJob[] }>('/careers/jobs', anonymous()).then((r) => r.data.data),
  getJob: (publicId: string) =>
    apiClient.get<{ data: CareersJob }>(`/careers/jobs/${publicId}`, anonymous()).then((r) => r.data.data),
  requestOtp: (email: string, turnstileToken: string) =>
    request<{ sent: boolean }>('/careers/verify/request', { email, turnstileToken }),
  confirmOtp: (email: string, code: string) =>
    request<{ token: string; expiresIn: number }>('/careers/verify/confirm', { email, code }),
  apply: (publicId: string, form: FormData) => {
    const token = getCareersToken();
    return apiClient
      .post<{ data: { applicationNumber: string; status: string } }>(
        `/careers/jobs/${publicId}/apply`,
        form,
        {
          ...anonymous(),
          // Let the browser set multipart/form-data with its boundary.
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        }
      )
      .then((r) => r.data.data);
  },
};
