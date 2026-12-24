import apiClient from './client';

/**
 * Professional development: training courses and certifications.
 *
 * Two surfaces, one module. `mine` is the caller's own record (Digital Me) and
 * needs no user id on the wire — the server scopes it to the token. The
 * `/users/:userId` calls are HR reading or recording on someone's behalf.
 */

export type DevelopmentStatus = 'pending' | 'verified' | 'rejected';

export interface Training {
  id: number;
  userId: number;
  title: string;
  provider: string | null;
  category: string | null;
  /** Calendar date, `YYYY-MM-DD`. */
  completedAt: string;
  hours: number | null;
  evidenceUrl: string | null;
  evidenceName: string | null;
  notes: string | null;
  status: DevelopmentStatus;
  verifiedAt: string | null;
  reviewNote: string | null;
  verifiedBy: { id: number; name: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface Certification {
  id: number;
  userId: number;
  name: string;
  issuer: string;
  kind: string | null;
  credentialId: string | null;
  issuedAt: string;
  /** null = does not expire. */
  expiresAt: string | null;
  verifyUrl: string | null;
  evidenceUrl: string | null;
  evidenceName: string | null;
  notes: string | null;
  status: DevelopmentStatus;
  verifiedAt: string | null;
  reviewNote: string | null;
  verifiedBy: { id: number; name: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface DevelopmentRecord {
  trainings: Training[];
  certifications: Certification[];
}

/** What a form sends. Dates are `YYYY-MM-DD`; empty strings become null. */
export interface TrainingInput {
  title: string;
  provider?: string | null;
  category?: string | null;
  completedAt: string;
  hours?: number | null;
  evidenceUrl?: string | null;
  evidenceName?: string | null;
  notes?: string | null;
}

export interface CertificationInput {
  name: string;
  issuer: string;
  kind?: string | null;
  credentialId?: string | null;
  issuedAt: string;
  expiresAt?: string | null;
  verifyUrl?: string | null;
  evidenceUrl?: string | null;
  evidenceName?: string | null;
  notes?: string | null;
}

export const developmentApi = {
  // ── My own record ────────────────────────────────────────────────────────
  getMine: async (): Promise<DevelopmentRecord> => {
    const res = await apiClient.get('/development/mine');
    return res.data.data;
  },

  createTraining: async (input: TrainingInput): Promise<Training> => {
    const res = await apiClient.post('/development/mine/trainings', input);
    return res.data.data;
  },

  updateTraining: async (id: number, input: TrainingInput): Promise<Training> => {
    const res = await apiClient.put(`/development/mine/trainings/${id}`, input);
    return res.data.data;
  },

  deleteTraining: async (id: number): Promise<void> => {
    await apiClient.delete(`/development/mine/trainings/${id}`);
  },

  createCertification: async (input: CertificationInput): Promise<Certification> => {
    const res = await apiClient.post('/development/mine/certifications', input);
    return res.data.data;
  },

  updateCertification: async (id: number, input: CertificationInput): Promise<Certification> => {
    const res = await apiClient.put(`/development/mine/certifications/${id}`, input);
    return res.data.data;
  },

  deleteCertification: async (id: number): Promise<void> => {
    await apiClient.delete(`/development/mine/certifications/${id}`);
  },

  // ── HR looking at someone else ───────────────────────────────────────────
  getForUser: async (userId: number): Promise<DevelopmentRecord> => {
    const res = await apiClient.get(`/development/users/${userId}`);
    return res.data.data;
  },

  addTrainingForUser: async (userId: number, input: TrainingInput): Promise<Training> => {
    const res = await apiClient.post(`/development/users/${userId}/trainings`, input);
    return res.data.data;
  },

  addCertificationForUser: async (
    userId: number,
    input: CertificationInput
  ): Promise<Certification> => {
    const res = await apiClient.post(`/development/users/${userId}/certifications`, input);
    return res.data.data;
  },

  reviewTraining: async (
    id: number,
    status: DevelopmentStatus,
    reviewNote?: string | null
  ): Promise<Training> => {
    const res = await apiClient.patch(`/development/trainings/${id}/review`, { status, reviewNote });
    return res.data.data;
  },

  reviewCertification: async (
    id: number,
    status: DevelopmentStatus,
    reviewNote?: string | null
  ): Promise<Certification> => {
    const res = await apiClient.patch(`/development/certifications/${id}/review`, {
      status,
      reviewNote,
    });
    return res.data.data;
  },

  removeTraining: async (id: number): Promise<void> => {
    await apiClient.delete(`/development/trainings/${id}`);
  },

  removeCertification: async (id: number): Promise<void> => {
    await apiClient.delete(`/development/certifications/${id}`);
  },
};
