import apiClient from './client';
import type {
  BudgetExpenditure,
  BudgetForm,
  BudgetItem,
  BudgetOption,
  BudgetSummary,
  ExpenditureForm,
  FiscalYearSummary,
} from '@/types';

/**
 * Budget Control API.
 *
 * Reads stay authenticated-only on the server (the requisition form's budget
 * picker is used by people without `budget.view`); mutations are permission
 * guarded server-side.
 */

export interface BudgetListParams {
  search?: string;
  category?: string;
  division?: string;
  status?: string;
  fiscalYear?: string;
  scope?: 'division' | 'programme';
  internalProjectId?: number;
  page?: number;
  limit?: number;
}

export interface BudgetListResult {
  data: BudgetItem[];
  meta: { currentPage: number; lastPage: number; perPage: number; total: number };
}

export const budgetApi = {
  list: (params: BudgetListParams = {}) =>
    apiClient.get('/budget', { params }).then((res) => res.data as BudgetListResult),

  get: (id: number) =>
    apiClient.get(`/budget/${id}`).then((res) => res.data.data as BudgetItem),

  create: (payload: BudgetForm) =>
    apiClient.post('/budget', payload).then((res) => res.data.data as BudgetItem),

  update: (id: number, payload: BudgetForm) =>
    apiClient.put(`/budget/${id}`, payload).then((res) => res.data.data as BudgetItem),

  remove: (id: number) => apiClient.delete(`/budget/${id}`).then((res) => res.data),

  submit: (id: number) =>
    apiClient.post(`/budget/${id}/submit`).then((res) => res.data.data as BudgetItem),

  approve: (id: number, comment?: string) =>
    apiClient
      .post(`/budget/${id}/approve`, { comment: comment ?? null })
      .then((res) => res.data.data as BudgetItem),

  reject: (id: number, comment: string) =>
    apiClient
      .post(`/budget/${id}/reject`, { comment })
      .then((res) => res.data.data as BudgetItem),

  requestAmendment: (id: number, comment: string) =>
    apiClient
      .post(`/budget/${id}/request-amendment`, { comment })
      .then((res) => res.data.data as BudgetItem),

  fiscalYears: () =>
    apiClient.get('/budget/fiscal-years').then((res) => res.data.data as FiscalYearSummary[]),

  options: (status = 'approved,active') =>
    apiClient
      .get('/budget/options', { params: { status } })
      .then((res) => res.data.data as BudgetOption[]),

  summary: (params: { fiscalYear?: string; division?: string; scope?: string } = {}) =>
    apiClient
      .get('/budget/summary', { params })
      .then((res) => res.data.data as BudgetSummary),

  expenditures: (id: number) =>
    apiClient
      .get(`/budget/${id}/expenditures`)
      .then((res) => res.data.data as BudgetExpenditure[]),

  addExpenditure: (id: number, payload: ExpenditureForm) =>
    apiClient
      .post(`/budget/${id}/expenditures`, payload)
      .then((res) => res.data.data as BudgetExpenditure),

  removeExpenditure: (id: number, expenditureId: number) =>
    apiClient.delete(`/budget/${id}/expenditures/${expenditureId}`).then((res) => res.data),
};

/** The API error envelope is `{ error }`; fall back to a supplied sentence. */
export function budgetErrorMessage(error: any, fallback: string): string {
  return error?.response?.data?.error || error?.response?.data?.message || fallback;
}
