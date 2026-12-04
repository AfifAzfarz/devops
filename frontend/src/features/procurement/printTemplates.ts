import {
  documentHeader,
  escapeHtml as esc,
  signatureBlock,
  type CompanyIdentity,
} from '@/lib/printDocument';

/**
 * HTML builders for the printable procurement documents. They receive the
 * already-loaded row (list or detail) and return the body markup used by
 * `printDocument`.
 */

const money = (value: unknown, currency = 'MYR') =>
  `${esc(currency)} ${Number(value || 0).toLocaleString('en-MY', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const date = (value: unknown) =>
  value ? new Date(String(value)).toLocaleDateString('en-MY') : '—';

export function buildPurchaseOrderHtml(po: any, company: CompanyIdentity): string {
  const currency = po.currency || 'MYR';
  const rows = (po.items ?? [])
    .map(
      (item: any, index: number) => `
        <tr>
          <td class="center">${index + 1}</td>
          <td>
            <div><strong>${esc(item.description)}</strong></div>
            ${item.remark ? `<div class="remark">${esc(item.remark)}</div>` : ''}
          </td>
          <td class="center">${esc(item.qty)}</td>
          <td>${esc(item.uom || '—')}</td>
          <td class="right">${money(item.unitPrice, currency)}</td>
          <td class="right">${money(item.totalAmount, currency)}</td>
        </tr>`
    )
    .join('');

  return `
    ${documentHeader(company, 'PURCHASE ORDER', po.poNumber, `<div class="muted">Date: ${date(po.createdAt)}</div>`)}
    <div class="grid">
      <div><span class="label">Vendor:</span> ${esc(po.vendor?.name || '—')}</div>
      <div><span class="label">Status:</span> ${esc(String(po.status).replace(/_/g, ' '))}</div>
      <div><span class="label">Contact:</span> ${esc(po.vendor?.contactPerson || '—')}</div>
      <div><span class="label">Expected delivery:</span> ${date(po.expectedDeliveryDate)}</div>
      <div><span class="label">Email:</span> ${esc(po.vendor?.email || '—')}</div>
      <div><span class="label">Payment terms:</span> ${esc(po.paymentTerms || '—')}</div>
      <div><span class="label">Deliver to:</span> ${esc(po.deliveryAddress || '—')}</div>
      <div><span class="label">Reference:</span> ${esc(po.requisition ? `Requisition #${po.requisition.id}` : '—')}</div>
    </div>

    <table>
      <thead>
        <tr>
          <th class="center" style="width:32px">No.</th>
          <th>Description</th>
          <th class="center" style="width:56px">Qty</th>
          <th style="width:64px">UoM</th>
          <th class="right" style="width:110px">Unit Price</th>
          <th class="right" style="width:110px">Total</th>
        </tr>
      </thead>
      <tbody>${rows || '<tr><td colspan="6" class="center">No line items</td></tr>'}</tbody>
    </table>

    <div class="totals">
      <div class="row"><span>Subtotal</span><span>${money(po.totalAmount, currency)}</span></div>
      <div class="row"><span>Tax</span><span>${money(po.taxAmount, currency)}</span></div>
      <div class="row total"><span>Grand total</span><span>${money(po.grandTotal, currency)}</span></div>
    </div>

    ${po.notes ? `<div class="section"><h2>Notes</h2><div>${esc(po.notes)}</div></div>` : ''}

    ${signatureBlock(`Prepared by${po.createdBy?.name ? ` — ${po.createdBy.name}` : ''}`, `Approved by${po.approvedBy?.name ? ` — ${po.approvedBy.name}` : ''}`)}
  `;
}

export function buildRfqHtml(rfq: any, company: CompanyIdentity): string {
  const source = rfq.requisition
    ? rfq.requisition.referenceNumber || `Requisition #${rfq.requisition.id}`
    : '—';
  const rows = (rfq.items ?? [])
    .map(
      (item: any, index: number) => `
        <tr>
          <td class="center">${index + 1}</td>
          <td>
            <div><strong>${esc(item.description)}</strong></div>
            ${item.specification ? `<div class="remark">${esc(item.specification)}</div>` : ''}
          </td>
          <td class="center">${esc(item.qty)}</td>
          <td>${esc(item.uom || '—')}</td>
        </tr>`
    )
    .join('');

  return `
    ${documentHeader(company, 'REQUEST FOR QUOTATION', rfq.rfqNumber, `<div class="muted">Closing: ${date(rfq.closingDate)}</div>`)}
    <div class="grid">
      <div><span class="label">Title:</span> ${esc(rfq.title)}</div>
      <div><span class="label">Type:</span> ${esc(rfq.type || '—')}</div>
      <div><span class="label">Source:</span> ${esc(source)}</div>
      <div><span class="label">Status:</span> ${esc(String(rfq.status).replace(/_/g, ' '))}</div>
    </div>

    ${
      rfq.description
        ? `<div class="section"><h2>Scope</h2><div>${esc(rfq.description)}</div></div>`
        : ''
    }

    <table>
      <thead>
        <tr>
          <th class="center" style="width:32px">No.</th>
          <th>Item / specification</th>
          <th class="center" style="width:64px">Qty</th>
          <th style="width:72px">UoM</th>
        </tr>
      </thead>
      <tbody>${rows || '<tr><td colspan="4" class="center">No items</td></tr>'}</tbody>
    </table>

    <div class="section">
      <h2>Submission</h2>
      <div>Please submit your quotation through the secure vendor link emailed to you, before the closing date above. Prices, delivery lead time, validity and payment terms must be stated.</div>
    </div>

    ${signatureBlock('Issued by procurement', 'Received by vendor')}
  `;
}

const METHOD_DETAIL_LABELS: Record<string, string> = {
  bankName: 'Bank',
  accountNumber: 'Account number',
  transactionRef: 'Transaction reference',
  chequeNumber: 'Cheque number',
  chequeDate: 'Cheque date',
  receivedBy: 'Received by',
  receiptNumber: 'Receipt number',
  provider: 'Provider / channel',
  transactionId: 'Transaction ID',
};

export function buildPaymentReceiptHtml(
  payment: any,
  company: CompanyIdentity,
  methodLabel?: string
): string {
  const currency = payment.currency || 'MYR';
  const details = (payment.metadata?.paymentDetails ?? {}) as Record<string, string>;
  const detailRows = Object.entries(details)
    .filter(([, value]) => Boolean(value))
    .map(
      ([key, value]) =>
        `<div><span class="label">${esc(METHOD_DETAIL_LABELS[key] ?? key)}:</span> ${esc(value)}</div>`
    )
    .join('');

  const against =
    payment.purchaseOrder?.poNumber || payment.directPurchase?.referenceNumber || '—';

  return `
    ${documentHeader(company, 'PAYMENT RECEIPT', payment.referenceNumber, `<div class="muted">Date: ${date(payment.paymentDate)}</div>`)}
    <div class="grid">
      <div><span class="label">Paid to:</span> ${esc(payment.vendor?.name || '—')}</div>
      <div><span class="label">Against:</span> ${esc(against)}</div>
      <div><span class="label">Invoice:</span> ${esc(payment.invoiceNumber || '—')}</div>
      <div><span class="label">Method:</span> ${esc(methodLabel || payment.paymentMethod || '—')}</div>
      ${detailRows}
    </div>

    <table>
      <thead>
        <tr><th>Description</th><th class="right" style="width:150px">Amount</th></tr>
      </thead>
      <tbody>
        <tr><td>Payment against ${esc(against)}</td><td class="right">${money(payment.amount, currency)}</td></tr>
        <tr><td>Tax</td><td class="right">${money(payment.taxAmount, currency)}</td></tr>
        <tr><td><strong>Total paid</strong></td><td class="right"><strong>${money(payment.totalPaid ?? payment.amount, currency)}</strong></td></tr>
      </tbody>
    </table>

    ${payment.notes ? `<div class="section"><h2>Notes</h2><div>${esc(payment.notes)}</div></div>` : ''}

    ${signatureBlock('Paid by', 'Received by vendor')}
  `;
}

export function buildGoodsReceiptHtml(grn: any, company: CompanyIdentity): string {
  const rows = (grn.items ?? [])
    .map(
      (item: any, index: number) => `
        <tr>
          <td class="center">${index + 1}</td>
          <td>
            <div><strong>${esc(item.description)}</strong></div>
            ${item.rejectionReason ? `<div class="remark">Rejected: ${esc(item.rejectionReason)}</div>` : ''}
          </td>
          <td class="center">${esc(item.orderedQty)}</td>
          <td class="center">${esc(item.receivedQty)}</td>
          <td class="center">${esc(item.acceptedQty)}</td>
          <td class="center">${esc(item.rejectedQty ?? 0)}</td>
        </tr>`
    )
    .join('');

  return `
    ${documentHeader(company, 'GOODS RECEIPT NOTE', grn.grnNumber, `<div class="muted">Received: ${date(grn.receivedDate)}</div>`)}
    <div class="grid">
      <div><span class="label">Purchase order:</span> ${esc(grn.purchaseOrder?.poNumber || '—')}</div>
      <div><span class="label">Vendor:</span> ${esc(grn.purchaseOrder?.vendor?.name || '—')}</div>
      <div><span class="label">Status:</span> ${esc(String(grn.status).replace(/_/g, ' '))}</div>
      <div><span class="label">Inspected by:</span> ${esc(grn.inspectedBy || '—')}</div>
    </div>

    <table>
      <thead>
        <tr>
          <th class="center" style="width:32px">No.</th>
          <th>Item</th>
          <th class="center" style="width:70px">Ordered</th>
          <th class="center" style="width:70px">Received</th>
          <th class="center" style="width:70px">Accepted</th>
          <th class="center" style="width:70px">Rejected</th>
        </tr>
      </thead>
      <tbody>${rows || '<tr><td colspan="6" class="center">No items</td></tr>'}</tbody>
    </table>

    ${grn.inspectionNotes ? `<div class="section"><h2>Inspection notes</h2><div>${esc(grn.inspectionNotes)}</div></div>` : ''}

    <div class="section">
      <div>This note confirms the quantities above were received against the purchase order. Acceptance is subject to the inspection recorded by the receiving officer.</div>
    </div>

    ${signatureBlock('Received by', 'Inspected by')}
  `;
}
