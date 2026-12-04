import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { FormDialog } from '@/components/ui/form-dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { DatePicker } from '@/components/ui/date-picker';
import { RichListBox } from '@/components/ui/rich-listbox';
import { PageHeader } from '@/components/layout/PageHeader';
import { DataTable, type DataTableColumn } from '@/components/DataTable';
import { StatusBadge } from '@/components/ui/status-badge';
import { Plus, Send, Trash2, Check, Ban, ReceiptText, ShoppingCart, Printer } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { Can } from '@/components/Can';
import toast from '@/lib/toast';
import { formatMYR } from '@/lib/format';
import { finishPrint, loadCompanyIdentity, openPrintWindow } from '@/lib/printDocument';
import { buildPaymentReceiptHtml } from '@/features/procurement/printTemplates';
import { cn } from '@/lib/utils';
import { useReferenceData, toSelectOptions } from '@/hooks/useReferenceData';

interface Payment {
  id: number;
  referenceNumber: string;
  amount: number;
  taxAmount: number;
  totalPaid: number;
  currency: string;
  status: string;
  paymentMethod?: string | null;
  paymentDate?: string | null;
  invoiceNumber?: string | null;
  notes?: string | null;
  metadata?: { paymentDetails?: Record<string, string> } | null;
  purchaseOrder?: { id: number; poNumber: string } | null;
  directPurchase?: { id: number; referenceNumber: string } | null;
  vendor?: { id: number; name: string } | null;
  paidBy?: { id: number; name: string } | null;
}

interface DirectPurchaseOption {
  id: number;
  referenceNumber: string;
  description: string;
  grandTotal: number | string;
  taxAmount?: number | string;
  status: string;
  vendor?: { id: number; name: string } | null;
  vendorName?: string | null;
}

interface PurchaseOrderOption {
  id: number;
  poNumber: string;
  grandTotal: number | string;
  taxAmount?: number | string;
  status: string;
  vendor?: { id: number; name: string } | null;
}

type PaymentSource = 'dp' | 'po';

const NONE = 'none';

/** Detail fields each payment method needs on top of amount/date. */
const METHOD_FIELDS: Record<
  string,
  { key: string; label: string; placeholder?: string; type?: 'text' | 'date' }[]
> = {
  bank_transfer: [
    { key: 'bankName', label: 'Bank name', placeholder: 'e.g. Maybank' },
    { key: 'accountNumber', label: 'Account number', placeholder: 'e.g. 5140 1234 5678' },
    { key: 'transactionRef', label: 'Transaction reference', placeholder: 'e.g. TRX-2026-8891' },
  ],
  cheque: [
    { key: 'chequeNumber', label: 'Cheque number', placeholder: 'e.g. 004512' },
    { key: 'bankName', label: 'Bank name', placeholder: 'e.g. CIMB Bank' },
    { key: 'chequeDate', label: 'Cheque date', type: 'date' },
  ],
  cash: [
    { key: 'receivedBy', label: 'Received by', placeholder: 'e.g. Ahmad Faiz' },
    { key: 'receiptNumber', label: 'Receipt number', placeholder: 'e.g. RC-2026-0031' },
  ],
  online: [
    { key: 'provider', label: 'Provider / channel', placeholder: 'e.g. FPX, DuitNow, Stripe' },
    { key: 'transactionId', label: 'Transaction ID', placeholder: 'e.g. pi_3Nx82AbC' },
  ],
};

const METHOD_HINT: Record<string, string> = {
  bank_transfer: 'Record the bank and transfer reference so the payment can be reconciled.',
  cheque: 'Record the cheque number and bank; the cheque date can differ from today.',
  cash: 'Record who received the cash and the receipt number issued.',
  online: 'Record the gateway/provider and its transaction ID.',
};

export function PaymentListPage() {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [isCreateOpen, setIsCreateOpen] = useState(false);

  const [sourceType, setSourceType] = useState<PaymentSource>('dp');
  const [sourceId, setSourceId] = useState(NONE);
  const [paymentDate, setPaymentDate] = useState('');
  const [amount, setAmount] = useState('');
  const [taxAmount, setTaxAmount] = useState('0');
  const [paymentMethod, setPaymentMethod] = useState(NONE);
  const [methodDetails, setMethodDetails] = useState<Record<string, string>>({});
  const [openPayment, setOpenPayment] = useState<Payment | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();

  const queryClient = useQueryClient();
  const { can } = useAuth();

  const { data: paymentMethods } = useReferenceData('payment_method');
  const paymentMethodOptions = toSelectOptions(paymentMethods);
  // Payment states are master data too — a new state added in Admin settings
  // appears in this filter without a code change.
  const { data: paymentStatusData } = useReferenceData('status_payment');
  const paymentStatuses = toSelectOptions(paymentStatusData);

  useEffect(() => {
    if (!isCreateOpen) return;
    setSourceType('dp');
    setSourceId(NONE);
    setPaymentDate('');
    setAmount('');
    setTaxAmount('0');
    setPaymentMethod(NONE);
    setMethodDetails({});
  }, [isCreateOpen]);

  const { data: payments = [], isLoading } = useQuery({
    queryKey: ['payments', search, statusFilter],
    queryFn: () => {
      const params = new URLSearchParams();
      if (search) params.set('search', search);
      if (statusFilter && statusFilter !== 'all') params.set('status', statusFilter);
      return apiClient.get(`/payments?${params}`).then((r) => r.data.data);
    },
  });

  // Notifications deep-link to `?open=<id>` — open that payment's record.
  useEffect(() => {
    const open = searchParams.get('open');
    if (!open || payments.length === 0) return;
    const found = (payments as Payment[]).find((payment) => String(payment.id) === open);
    if (found) setOpenPayment(found);
    const next = new URLSearchParams(searchParams);
    next.delete('open');
    setSearchParams(next, { replace: true });
  }, [searchParams, payments, setSearchParams]);

  const { data: directPurchases = [] } = useQuery({
    queryKey: ['directPurchases', 'for-payment'],
    enabled: isCreateOpen,
    queryFn: async () => {
      const res = await apiClient.get('/direct-purchases', { params: { limit: 100 } });
      return ((res.data.data ?? []) as DirectPurchaseOption[]).filter(
        (purchase) => purchase.status !== 'cancelled'
      );
    },
  });

  const { data: purchaseOrders = [] } = useQuery({
    queryKey: ['purchaseOrders', 'for-payment'],
    enabled: isCreateOpen,
    queryFn: async () => {
      const res = await apiClient.get('/purchase-orders', { params: { limit: 100 } });
      return ((res.data.data ?? []) as PurchaseOrderOption[]).filter(
        (order) => order.status !== 'cancelled'
      );
    },
  });

  const createMutation = useMutation({
    mutationFn: (data: any) => apiClient.post('/payments', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['payments'] });
      setIsCreateOpen(false);
      toast.success('Payment created');
    },
    onError: (err: any) =>
      toast.error(err.response?.data?.error || 'Failed to create payment'),
  });

  const submitMutation = useMutation({
    mutationFn: (id: number) => apiClient.put(`/payments/${id}/submit`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['payments'] });
      toast.success('Payment submitted for approval');
    },
  });

  const approveMutation = useMutation({
    mutationFn: (id: number) => apiClient.put(`/payments/${id}/approve`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['payments'] });
      toast.success('Payment approved and marked as paid');
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (id: number) => apiClient.delete(`/payments/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['payments'] });
      toast.success('Payment cancelled');
    },
  });

  const changeSourceType = (type: PaymentSource) => {
    setSourceType(type);
    setSourceId(NONE);
    setAmount('');
    setTaxAmount('0');
  };

  /** Picking a document pre-fills its outstanding totals. */
  const changeSource = (value: string) => {
    setSourceId(value);
    if (value === NONE) return;

    if (sourceType === 'dp') {
      const purchase = directPurchases.find((item) => String(item.id) === value);
      if (purchase) {
        setAmount(String(Number(purchase.grandTotal) || ''));
        setTaxAmount(String(Number(purchase.taxAmount) || 0));
      }
    } else {
      const order = purchaseOrders.find((item) => String(item.id) === value);
      if (order) {
        setAmount(String(Number(order.grandTotal) || ''));
        setTaxAmount(String(Number(order.taxAmount) || 0));
      }
    }
  };

  const changeMethod = (value: string) => {
    setPaymentMethod(value);
    // Details are method-specific; carrying them across would mislabel fields.
    setMethodDetails({});
  };

  const handleCreate = (e: React.FormEvent<HTMLFormElement>) => {
    const formData = new FormData(e.currentTarget);
    if (sourceId === NONE) {
      toast.error('Select the direct purchase or purchase order this payment settles');
      return;
    }

    const base = Number(amount) || 0;
    const tax = Number(taxAmount) || 0;
    const details = Object.fromEntries(
      Object.entries(methodDetails)
        .map(([key, value]) => [key, value.trim()])
        .filter(([, value]) => Boolean(value))
    );

    createMutation.mutate({
      purchaseOrderId: sourceType === 'po' ? Number(sourceId) : null,
      directPurchaseId: sourceType === 'dp' ? Number(sourceId) : null,
      amount: base,
      taxAmount: tax,
      totalPaid: base + tax,
      paymentMethod: paymentMethod === NONE ? null : paymentMethod,
      paymentDate: paymentDate || null,
      invoiceNumber: String(formData.get('invoiceNumber') ?? '').trim() || null,
      notes: String(formData.get('notes') ?? '').trim() || null,
      paymentDetails: details,
    });
  };

  const handlePrint = async (payment: Payment) => {
    const printWindow = openPrintWindow();
    if (!printWindow) return;
    const company = await loadCompanyIdentity();
    finishPrint(
      printWindow,
      `Payment ${payment.referenceNumber}`,
      buildPaymentReceiptHtml(payment, company, methodLabel(payment.paymentMethod))
    );
  };

  const methodLabel = (value?: string | null) =>
    paymentMethodOptions.find((option) => option.value === value)?.label ?? value ?? '-';

  const total = (Number(amount) || 0) + (Number(taxAmount) || 0);
  const detailFields = METHOD_FIELDS[paymentMethod] ?? [];

  const columns: DataTableColumn<Payment>[] = [
    {
      key: 'referenceNumber',
      header: 'Payment',
      accessor: (p) => (
        <div className="min-w-0 space-y-1">
          <span className="font-mono text-sm font-medium">{p.referenceNumber}</span>
          <p className="truncate text-sm">
            {p.vendor?.name || 'No vendor'}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {p.purchaseOrder?.poNumber || p.directPurchase?.referenceNumber || '—'}
            {p.invoiceNumber ? ` · Invoice ${p.invoiceNumber}` : ''}
          </p>
        </div>
      ),
      sortValue: (p) => p.referenceNumber,
      sortable: true,
      className: 'min-w-[240px]',
      headerClassName: 'min-w-[240px]',
    },
    {
      key: 'totalPaid',
      header: 'Amount',
      accessor: (p) => (
        <span className="tabular-nums">{formatMYR(Number(p.totalPaid))}</span>
      ),
      sortValue: (p) => Number(p.totalPaid),
      sortable: true,
    },
    {
      key: 'paymentMethod',
      header: 'Method',
      accessor: (p) => methodLabel(p.paymentMethod),
    },
    {
      key: 'paymentDate',
      header: 'Date',
      accessor: (p) => (p.paymentDate ? new Date(p.paymentDate).toLocaleDateString() : '-'),
      sortValue: (p) => (p.paymentDate ? new Date(p.paymentDate).getTime() : null),
      sortable: true,
    },
    {
      key: 'paidBy',
      header: 'Paid By',
      accessor: (p) => p.paidBy?.name || '-',
    },
    {
      key: 'status',
      header: 'Status',
      accessor: (p) => <StatusBadge domain="payment" value={p.status} />,
      sortValue: (p) => p.status,
      sortable: true,
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (p) => (
        <div className="flex gap-1">
          <Button variant="ghost" size="sm" onClick={() => handlePrint(p)} title="Print receipt">
            <Printer className="h-4 w-4" />
          </Button>
          {p.status === 'draft' && can('procurement.payment.manage') && (
            <Button
              variant="ghost"
              size="sm"
              title="Submit for approval"
              onClick={() => submitMutation.mutate(p.id)}
            >
              <Send className="h-4 w-4" />
            </Button>
          )}
          {p.status === 'submitted' && can('procurement.payment.approve') && (
            <Button
              variant="ghost"
              size="sm"
              title="Approve payment"
              onClick={() => approveMutation.mutate(p.id)}
            >
              <Check className="h-4 w-4" />
            </Button>
          )}
          {p.status !== 'paid' && can('procurement.payment.manage') && (
            <Button
              variant="ghost"
              size="sm"
              title="Cancel payment"
              onClick={() => cancelMutation.mutate(p.id)}
            >
              <Trash2 className="h-4 w-4 text-destructive" />
            </Button>
          )}
        </div>
      ),
    },
  ];

  const sourceOptions =
    sourceType === 'dp'
      ? [
          { value: NONE, label: 'No direct purchase selected', icon: Ban },
          ...directPurchases.map((purchase) => ({
            value: String(purchase.id),
            label: purchase.referenceNumber,
            description: [
              purchase.description,
              purchase.vendor?.name || purchase.vendorName,
              formatMYR(Number(purchase.grandTotal)),
            ]
              .filter(Boolean)
              .join(' · '),
            icon: ReceiptText,
          })),
        ]
      : [
          { value: NONE, label: 'No purchase order selected', icon: Ban },
          ...purchaseOrders.map((order) => ({
            value: String(order.id),
            label: order.poNumber,
            description: [
              order.vendor?.name,
              formatMYR(Number(order.grandTotal)),
              order.status?.replace(/_/g, ' '),
            ]
              .filter(Boolean)
              .join(' · '),
            icon: ShoppingCart,
          })),
        ];

  return (
    <div className="space-y-6">
      <PageHeader title="Payments" description="Track payments against purchase orders and direct purchases">
        <Can permission="procurement.payment.manage">
          <Button onClick={() => setIsCreateOpen(true)}>
            <Plus className="mr-2 h-4 w-4" /> New Payment
          </Button>
        </Can>
      </PageHeader>

      <FormDialog
        open={isCreateOpen}
        onOpenChange={setIsCreateOpen}
        title="Create Payment"
        description="Record a payment against a purchase order or a direct purchase"
        maxWidth="xl"
        onSubmit={handleCreate}
        submitLabel="Create"
        isSubmitting={createMutation.isPending}
      >
        <div className="space-y-2">
          <Label>Settles *</Label>
          <div className="inline-flex rounded-md border border-border/60 p-0.5">
            {(
              [
                { value: 'dp', label: 'Direct purchase' },
                { value: 'po', label: 'Purchase order' },
              ] as { value: PaymentSource; label: string }[]
            ).map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => changeSourceType(option.value)}
                className={cn(
                  'rounded px-3 py-1.5 text-sm transition-colors',
                  sourceType === option.value
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-muted'
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
          <RichListBox
            value={sourceId}
            onChange={changeSource}
            items={sourceOptions}
            placeholder={
              sourceType === 'dp' ? 'Select a direct purchase' : 'Select a purchase order'
            }
            searchPlaceholder={
              sourceType === 'dp'
                ? 'Search by reference, description or vendor…'
                : 'Search by PO number or vendor…'
            }
            emptyMessage={
              sourceType === 'dp'
                ? 'No direct purchases found.'
                : 'No purchase orders found.'
            }
          />
          <p className="text-xs text-muted-foreground">
            {sourceType === 'dp'
              ? 'Only direct purchases that are not cancelled are listed.'
              : 'The payment is recorded against the order and its vendor.'}
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label>Amount (MYR) *</Label>
            <Input
              type="number"
              min="0"
              step="0.01"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              placeholder="0.00"
              required
            />
          </div>
          <div className="space-y-2">
            <Label>Tax amount (MYR)</Label>
            <Input
              type="number"
              min="0"
              step="0.01"
              value={taxAmount}
              onChange={(event) => setTaxAmount(event.target.value)}
              placeholder="0.00"
            />
          </div>
          <div className="space-y-2">
            <Label>Invoice number</Label>
            <Input name="invoiceNumber" placeholder="e.g. INV-2026-0042" />
          </div>
          <div className="space-y-2">
            <Label>Payment date</Label>
            <DatePicker value={paymentDate} onChange={setPaymentDate} />
          </div>
        </div>

        <div className="flex items-center justify-between rounded-md border px-3 py-2 text-sm dark:border-gray-700">
          <span className="text-muted-foreground">Total paid</span>
          <span className="font-semibold tabular-nums">{formatMYR(total)}</span>
        </div>

        <div className="space-y-3 rounded-md border px-4 py-3 dark:border-gray-700">
          <div className="space-y-2">
            <Label>Payment method</Label>
            <Select value={paymentMethod} onValueChange={changeMethod}>
              <SelectTrigger>
                <SelectValue placeholder="Select how the payment was made" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Not specified</SelectItem>
                {paymentMethodOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {METHOD_HINT[paymentMethod] && (
              <p className="text-xs text-muted-foreground">{METHOD_HINT[paymentMethod]}</p>
            )}
          </div>

          {detailFields.length > 0 && (
            <div className="grid gap-4 sm:grid-cols-2">
              {detailFields.map((field) => (
                <div key={field.key} className="space-y-2">
                  <Label>{field.label}</Label>
                  {field.type === 'date' ? (
                    <DatePicker
                      value={methodDetails[field.key] ?? ''}
                      onChange={(value) =>
                        setMethodDetails((previous) => ({ ...previous, [field.key]: value }))
                      }
                    />
                  ) : (
                    <Input
                      value={methodDetails[field.key] ?? ''}
                      onChange={(event) =>
                        setMethodDetails((previous) => ({
                          ...previous,
                          [field.key]: event.target.value,
                        }))
                      }
                      placeholder={field.placeholder}
                    />
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-2">
          <Label>Notes</Label>
          <Textarea
            name="notes"
            rows={2}
            placeholder="Anything the approver should know — part-payment, retention, etc."
          />
        </div>
      </FormDialog>

      <FormDialog
        open={openPayment !== null}
        onOpenChange={(open) => !open && setOpenPayment(null)}
        title={`Payment ${openPayment?.referenceNumber ?? ''}`}
        description="Payment record — read-only"
        maxWidth="lg"
        onSubmit={() => setOpenPayment(null)}
        footer={
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => openPayment && handlePrint(openPayment)}
            >
              <Printer className="mr-2 h-4 w-4" /> Print receipt
            </Button>
            <Button type="button" onClick={() => setOpenPayment(null)}>
              Close
            </Button>
          </div>
        }
      >
        {openPayment && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <StatusBadge domain="payment" value={openPayment.status} />
              <span className="text-2xl font-bold tabular-nums">
                {formatMYR(Number(openPayment.totalPaid))}
              </span>
            </div>
            <div className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Against</p>
                <p className="font-mono">
                  {openPayment.purchaseOrder?.poNumber ||
                    openPayment.directPurchase?.referenceNumber ||
                    '—'}
                </p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Vendor</p>
                <p>{openPayment.vendor?.name || '—'}</p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Invoice</p>
                <p>{openPayment.invoiceNumber || '—'}</p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Date</p>
                <p>
                  {openPayment.paymentDate
                    ? new Date(openPayment.paymentDate).toLocaleDateString()
                    : '—'}
                </p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Method</p>
                <p>{methodLabel(openPayment.paymentMethod)}</p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Recorded by</p>
                <p>{openPayment.paidBy?.name || '—'}</p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Amount</p>
                <p className="tabular-nums">{formatMYR(Number(openPayment.amount))}</p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Tax</p>
                <p className="tabular-nums">{formatMYR(Number(openPayment.taxAmount))}</p>
              </div>
            </div>
            {openPayment.metadata?.paymentDetails &&
              Object.keys(openPayment.metadata.paymentDetails).length > 0 && (
                <div className="rounded-md border px-3 py-2 text-sm dark:border-gray-700">
                  <p className="mb-1 text-xs uppercase tracking-wide text-muted-foreground">
                    Payment details
                  </p>
                  {Object.entries(openPayment.metadata.paymentDetails).map(([key, value]) => (
                    <p key={key}>
                      <span className="text-muted-foreground">{key}:</span> {value}
                    </p>
                  ))}
                </div>
              )}
            {openPayment.notes && (
              <div className="rounded-md border px-3 py-2 text-sm dark:border-gray-700">
                <p className="mb-1 text-xs uppercase tracking-wide text-muted-foreground">
                  Notes
                </p>
                {openPayment.notes}
              </div>
            )}
          </div>
        )}
      </FormDialog>

      <DataTable
        columns={columns}
        data={payments}
        loading={isLoading}
        search={{ value: search, onChange: setSearch, placeholder: 'Search payments...' }}
        filters={
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-[160px]"><SelectValue placeholder="All Status" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Status</SelectItem>
              {paymentStatuses.map((option) => (
                <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
        emptyTitle="No payments found"
      />
    </div>
  );
}
