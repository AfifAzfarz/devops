import axios from 'axios';

/**
 * Vendor quotation portal client.
 *
 * Deliberately separate from `apiClient`: no staff JWT interceptor, no 401
 * redirect to `/login`, no toast interceptor. The invitation token is the only
 * credential and travels in the Authorization header.
 */

const client = axios.create({
  baseURL: '/api',
  headers: { Accept: 'application/json' },
});

function auth(token: string) {
  return { headers: { Authorization: `Bearer ${token}` } };
}

export interface VendorRfqItem {
  id: number;
  description: string;
  specification: string | null;
  qty: number;
  uom: string | null;
}

export interface VendorQuoteLine {
  rfqItemId: number | null;
  unitPrice: number;
  totalAmount: number;
}

export interface VendorQuote {
  id: number;
  quotedAmount: number;
  currency: string;
  validityDays: number | null;
  deliveryDays: number | null;
  paymentTerms: string | null;
  remarks: string | null;
  status: string;
  isAwarded: boolean;
  items: VendorQuoteLine[];
  attachments: { url: string; name: string; size?: number; mimeType?: string; path?: string }[];
}

export interface VendorRfqPayload {
  rfq: {
    rfqNumber: string;
    title: string;
    description: string | null;
    type: string;
    closingDate: string | null;
    items: VendorRfqItem[];
  };
  vendor: { name: string; contactPerson: string | null };
  invitation: { status: string; expiresAt: string };
  existingQuote: VendorQuote | null;
}

export interface VendorQuoteSubmission {
  items: { rfqItemId: number; unitPrice: number }[];
  validityDays?: number | null;
  deliveryDays?: number | null;
  paymentTerms?: string | null;
  remarks?: string | null;
  attachments?: { url: string; name: string; size?: number; mimeType?: string; path?: string }[];
}

export const vendorPortalApi = {
  getRfq: (token: string) =>
    client.get('/vendor-portal/rfq', auth(token)).then((res) => res.data.data as VendorRfqPayload),

  submitQuote: (token: string, payload: VendorQuoteSubmission) =>
    client
      .post('/vendor-portal/rfq/quote', payload, auth(token))
      .then((res) => res.data as { success: boolean; data: { id: number; quotedAmount: number } }),

  upload: (token: string, files: FileList | File[]) => {
    const formData = new FormData();
    Array.from(files).forEach((file) => formData.append('files', file));
    return client
      .post('/vendor-portal/rfq/upload', formData, {
        headers: { Authorization: `Bearer ${token}` },
      })
      .then(
        (res) =>
          res.data.data as {
            url: string;
            name: string;
            size?: number;
            mimeType?: string;
            path?: string;
          }[]
      );
  },
};
