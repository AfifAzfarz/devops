import apiClient from '@/api/client';

/**
 * Printable documents.
 *
 * The platform has no PDF library: documents are rendered as HTML in a new
 * window and sent to the browser's print dialog, where "Save as PDF" produces
 * the file. That keeps formatting identical to what is on screen and avoids a
 * dependency on a server-side PDF pipeline.
 */

export interface CompanyIdentity {
  name: string;
  address: string;
  phone: string;
  email: string;
  registrationNo: string;
}

const FALLBACK_COMPANY: CompanyIdentity = {
  name: 'MAP2U SDN BHD',
  address: '',
  phone: '',
  email: '',
  registrationNo: '',
};

export async function loadCompanyIdentity(): Promise<CompanyIdentity> {
  try {
    const res = await apiClient.get('/settings', { params: { group: 'company' } });
    const data = (res.data?.data ?? {}) as Record<string, unknown>;
    const text = (key: string, fallback = '') =>
      typeof data[key] === 'string' ? (data[key] as string) : fallback;

    return {
      name: text('company.name', FALLBACK_COMPANY.name),
      address: text('company.address'),
      phone: text('company.phone'),
      email: text('company.email'),
      registrationNo: text('company.registrationNo'),
    };
  } catch {
    return FALLBACK_COMPANY;
  }
}

const PRINT_CSS = `
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; color: #111; padding: 24px; font-size: 12px; }
  .doc-header { display: flex; align-items: flex-start; justify-content: space-between; border-bottom: 2px solid #111; padding-bottom: 12px; margin-bottom: 18px; }
  .doc-header .brand { display: flex; align-items: center; gap: 12px; }
  .doc-header img { height: 48px; }
  .doc-header h1 { font-size: 17px; }
  .doc-header .meta { text-align: right; }
  .doc-header .meta .title { font-size: 16px; font-weight: bold; letter-spacing: .04em; }
  .doc-header .meta .number { font-family: Consolas, monospace; }
  .address { white-space: pre-line; color: #444; margin-bottom: 16px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 24px; margin-bottom: 16px; }
  .grid .label { font-weight: bold; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
  th, td { border: 1px solid #333; padding: 6px 8px; text-align: left; vertical-align: top; }
  th { background: #f0f0f0; font-size: 11px; text-transform: uppercase; letter-spacing: .03em; }
  td.right, th.right { text-align: right; }
  td.center { text-align: center; }
  .remark { color: #555; font-size: 11px; }
  .totals { width: 260px; margin-left: auto; margin-bottom: 16px; }
  .totals .row { display: flex; justify-content: space-between; padding: 3px 0; }
  .totals .row.total { border-top: 1px solid #111; font-weight: bold; font-size: 14px; padding-top: 6px; }
  .section { margin-bottom: 16px; }
  .section h2 { font-size: 12px; text-transform: uppercase; letter-spacing: .04em; margin-bottom: 4px; }
  .muted { color: #555; }
  .signatures { display: grid; grid-template-columns: 1fr 1fr; gap: 48px; margin-top: 48px; }
  .sig { border-top: 1px solid #111; padding-top: 6px; }
  .sig .line { height: 36px; }
  .footer { margin-top: 32px; font-size: 10px; color: #666; text-align: center; }
  @media print { body { padding: 0; } }
`;

export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (character) => {
    switch (character) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      case "'":
        return '&#39;';
      default:
        return character;
    }
  });
}

/**
 * Open the print window synchronously, inside the click handler. Browsers
 * block `window.open` after an `await`, and the company identity is fetched
 * asynchronously — so the window is opened first and filled when data lands.
 */
export function openPrintWindow(): Window | null {
  return window.open('', '_blank');
}

export function finishPrint(printWindow: Window, title: string, bodyHtml: string): void {
  printWindow.document.write(`
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8" />
        <title>${escapeHtml(title)}</title>
        <style>${PRINT_CSS}</style>
      </head>
      <body>${bodyHtml}</body>
    </html>
  `);
  printWindow.document.close();
  printWindow.print();
}

/** Convenience for documents whose data is already in hand. */
export function printDocument(title: string, bodyHtml: string): void {
  const printWindow = openPrintWindow();
  if (!printWindow) return;
  finishPrint(printWindow, title, bodyHtml);
}

export function documentHeader(
  company: CompanyIdentity,
  documentTitle: string,
  reference: string,
  extraMetaHtml = ''
): string {
  return `
    <div class="doc-header">
      <div class="brand">
        <img src="/api/branding/logo" alt="${escapeHtml(company.name)}" onerror="this.style.display='none'" />
        <div>
          <h1>${escapeHtml(company.name)}</h1>
          ${company.registrationNo ? `<div class="muted">Reg. No.: ${escapeHtml(company.registrationNo)}</div>` : ''}
        </div>
      </div>
      <div class="meta">
        <div class="title">${escapeHtml(documentTitle)}</div>
        <div class="number">${escapeHtml(reference)}</div>
        ${extraMetaHtml}
      </div>
    </div>
    ${
      company.address || company.phone || company.email
        ? `<div class="address">${escapeHtml(company.address)}${
            company.phone || company.email
              ? `<div>${escapeHtml([company.phone, company.email].filter(Boolean).join(' · '))}</div>`
              : ''
          }</div>`
        : ''
    }
  `;
}

export function signatureBlock(left: string, right: string): string {
  return `
    <div class="signatures">
      <div class="sig"><div class="line"></div>${escapeHtml(left)}</div>
      <div class="sig"><div class="line"></div>${escapeHtml(right)}</div>
    </div>
    <div class="footer">Generated from MyWork Portal · ${new Date().toLocaleString('en-MY')}</div>
  `;
}
