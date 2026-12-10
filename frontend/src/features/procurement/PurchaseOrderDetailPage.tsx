import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/api/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { StatusBadge } from '@/components/ui/status-badge';
import { InfoRow, DetailList } from '@/components/info-row';
import { PageHeader } from '@/components/layout/PageHeader';
import { DataTable, type DataTableColumn } from '@/components/DataTable';
import { ArrowLeft, PackageOpen, Printer, Send, Wallet } from 'lucide-react';
import { GoodsReceiptDialog } from '@/features/procurement/GoodsReceiptDialog';
import { finishPrint, loadCompanyIdentity, openPrintWindow } from '@/lib/printDocument';
import { buildPurchaseOrderHtml } from '@/features/procurement/printTemplates';
import { useAuth } from '@/hooks/useAuth';
import { approvalsApi } from '@/api/approvals';
import { useReferenceData, toSelectOptions } from '@/hooks/useReferenceData';
import toast from '@/lib/toast';

interface PoDetail {
  id: number;
  poNumber: string;
  type: string;
  status: string;
  totalAmount: number;
  taxAmount: number;
  grandTotal: number;
  currency: string;
  deliveryAddress?: string;
  expectedDeliveryDate?: string;
  paymentTerms?: string;
  notes?: string;
  vendor: { id: number; name: string; contactPerson?: string; email?: string; phone?: string };
  items: { id: number; description: string; remark?: string | null; qty: number; unitPrice: number; uom?: string; totalAmount: number; receivedQty: number }[];
  requisition?: { id: number; division?: string; totalEstimatedCost?: number };
  quotation?: { id: number; quotedAmount: number; vendor?: { name: string } };
  project?: { id: number; name: string };
  budgetItem?: { id: number; description: string; allocatedBudget: number; utilizedBudget: number };
  createdBy?: { id: number; name: string };
  approvedBy?: { id: number; name: string };
  goodsReceipts: { id: number; grnNumber: string; status: string; receivedDate: string }[];
  payments: {
    id: number;
    referenceNumber: string;
    amount: number;
    taxAmount?: number;
    totalPaid?: number;
    status: string;
    paymentMethod?: string | null;
    paymentDate?: string | null;
    invoiceNumber?: string | null;
    paidBy?: { id: number; name: string } | null;
  }[];
}

type PoItem = PoDetail['items'][number];
type GrRow = PoDetail['goodsReceipts'][number];
type PaymentRow = PoDetail['payments'][number];

export function PurchaseOrderDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { can, user } = useAuth();
  const [receiveOpen, setReceiveOpen] = useState(false);

  const { data: methodData } = useReferenceData('payment_method');
  const methodOptions = toSelectOptions(methodData);

  const { data: po, isLoading } = useQuery({
    queryKey: ['purchaseOrder', id],
    queryFn: () => apiClient.get(`/purchase-orders/${id}`).then((r) => r.data.data as PoDetail),
  });

  // Direct approve only works for a single-step chain where this user is the
  // current approver. Multi-step documents must be decided in /approvals.
  const { data: approvalHistory = [] } = useQuery({
    queryKey: ['po-approvals', id],
    queryFn: () => approvalsApi.history('PurchaseOrder', Number(id)),
    enabled: !!id && Number.isInteger(Number(id)),
  });
  const pendingApprovals = approvalHistory.filter((entry) => entry.status === 'pending');
  const canApproveDirectly =
    can('procurement.po.approve') &&
    po?.status === 'submitted' &&
    pendingApprovals.length === 1 &&
    pendingApprovals[0].approver.id === user?.id;

  const submitMutation = useMutation({
    mutationFn: () => apiClient.put(`/purchase-orders/${id}/submit`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['purchaseOrder', id] });
      toast.success('PO submitted for approval');
    },
  });

  const approveMutation = useMutation({
    mutationFn: () => apiClient.put(`/purchase-orders/${id}/approve`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['purchaseOrder', id] });
      toast.success('PO approved');
    },
  });

  if (isLoading) return <div className="text-center py-8">Loading...</div>;
  if (!po) return <div className="text-center py-8">Purchase order not found</div>;

  const money = (value: number | string | null | undefined) =>
    `${po.currency} ${Number(value || 0).toLocaleString('en-MY', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;

  const methodLabel = (value?: string | null) =>
    methodOptions.find((option) => option.value === value)?.label ?? value ?? '—';

  const paymentTotal = (payment: PaymentRow) =>
    Number(payment.totalPaid ?? payment.amount ?? 0);

  const paid = po.payments
    .filter((payment) => payment.status === 'paid')
    .reduce((sum, payment) => sum + paymentTotal(payment), 0);
  const outstandingUnits = po.items.reduce(
    (sum, item) => sum + Math.max(0, item.qty - item.receivedQty),
    0
  );
  const handlePrint = async () => {
    const printWindow = openPrintWindow();
    if (!printWindow) return;
    const company = await loadCompanyIdentity();
    finishPrint(printWindow, `Purchase Order ${po.poNumber}`, buildPurchaseOrderHtml(po, company));
  };

  const canReceive =
    outstandingUnits > 0 &&
    !['draft', 'submitted', 'cancelled'].includes(po.status) &&
    can('procurement.grn.manage');

  const itemColumns: DataTableColumn<PoItem>[] = [
    { key: 'description', header: 'Description', accessor: (item) => item.description },
    { key: 'remark', header: 'Remark', accessor: (item) => item.remark || '—' },
    { key: 'qty', header: 'Qty', accessor: (item) => item.qty },
    { key: 'unitPrice', header: 'Unit Price', align: 'right', accessor: (item) => <span className="tabular-nums">{money(item.unitPrice)}</span> },
    { key: 'uom', header: 'UoM', accessor: (item) => item.uom || '-' },
    { key: 'total', header: 'Total', align: 'right', accessor: (item) => <span className="tabular-nums">{money(item.totalAmount)}</span> },
    {
      key: 'receivedQty',
      header: 'Received Qty',
      render: (item) => (
        <Badge variant={item.receivedQty >= item.qty ? 'default' : 'outline'}>
          {item.receivedQty} / {item.qty}
        </Badge>
      ),
    },
  ];

  const grColumns: DataTableColumn<GrRow>[] = [
    { key: 'grnNumber', header: 'GRN #', className: 'font-mono text-sm', accessor: (gr) => gr.grnNumber },
    { key: 'receivedDate', header: 'Received', accessor: (gr) => new Date(gr.receivedDate).toLocaleDateString() },
    {
      key: 'status',
      header: 'Status',
      align: 'right',
      render: (gr) => <Badge variant="outline">{gr.status}</Badge>,
    },
  ];

  const paymentColumns: DataTableColumn<PaymentRow>[] = [
    {
      key: 'referenceNumber',
      header: 'Reference',
      accessor: (p) => (
        <div>
          <p className="font-mono text-xs font-medium">{p.referenceNumber}</p>
          {p.invoiceNumber && (
            <p className="text-[11px] text-muted-foreground">Invoice {p.invoiceNumber}</p>
          )}
        </div>
      ),
    },
    {
      key: 'paymentDate',
      header: 'Date',
      accessor: (p) => (
        <div>
          <p>{p.paymentDate ? new Date(p.paymentDate).toLocaleDateString() : '—'}</p>
          {p.paidBy?.name && (
            <p className="text-[11px] text-muted-foreground">{p.paidBy.name}</p>
          )}
        </div>
      ),
    },
    { key: 'method', header: 'Method', accessor: (p) => methodLabel(p.paymentMethod) },
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      accessor: (p) => <span className="tabular-nums">{money(paymentTotal(p))}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      align: 'right',
      render: (p) => <StatusBadge domain="payment" value={p.status} />,
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <Button variant="ghost" size="sm" onClick={() => navigate('/procurement/purchase-orders')} className="mb-2 -ml-2">
          <ArrowLeft className="h-4 w-4 mr-1" /> Back
        </Button>
        <PageHeader
          size="sm"
          title={po.poNumber}
          description={`${po.type.toUpperCase()} - ${po.vendor?.name}`}
        >
          {po.status === 'draft' && can('procurement.po.manage') && (
            <Button onClick={() => submitMutation.mutate()}>
              <Send className="mr-2 h-4 w-4" /> Submit for Approval
            </Button>
          )}
          {canApproveDirectly && (
            <Button onClick={() => approveMutation.mutate()}>Approve</Button>
          )}
          <Button variant="outline" onClick={handlePrint}>
            <Printer className="mr-2 h-4 w-4" /> Print
          </Button>
          {canReceive && (
            <Button variant="outline" onClick={() => setReceiveOpen(true)}>
              <PackageOpen className="mr-2 h-4 w-4" /> Receive goods
            </Button>
          )}
          {po.status !== 'draft' && po.status !== 'cancelled' && can('procurement.payment.manage') && (
            <Button variant="outline" onClick={() => navigate('/procurement/payments')}>
              <Wallet className="mr-2 h-4 w-4" /> Record payment
            </Button>
          )}
        </PageHeader>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card>
          <CardHeader><CardTitle className="text-sm">Summary</CardTitle></CardHeader>
          <CardContent>
            <DetailList>
              <InfoRow label="Status" value={<StatusBadge domain="po" value={po.status} />} />
              <InfoRow label="Type" value={<Badge variant="outline">{po.type.toUpperCase()}</Badge>} />
              <InfoRow
                label="Grand Total"
                value={<span className="text-xl font-bold tabular-nums">{money(po.grandTotal)}</span>}
              />
              <InfoRow
                label="Expected Delivery"
                value={po.expectedDeliveryDate ? new Date(po.expectedDeliveryDate).toLocaleDateString() : '-'}
              />
            </DetailList>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-sm">Details</CardTitle></CardHeader>
          <CardContent>
            <p className="font-medium mb-2">{po.vendor?.name}</p>
            <DetailList>
              {po.vendor?.contactPerson && <InfoRow label="Contact" value={po.vendor.contactPerson} />}
              {po.vendor?.email && <InfoRow label="Email" value={po.vendor.email} />}
              {po.vendor?.phone && <InfoRow label="Phone" value={po.vendor.phone} />}
              {po.project && <InfoRow label="Project" value={po.project.name} />}
              {po.requisition && <InfoRow label="Requisition" value={`#${po.requisition.id}`} />}
              {po.budgetItem && <InfoRow label="Budget" value={po.budgetItem.description} />}
              {po.createdBy && <InfoRow label="Created by" value={po.createdBy.name} />}
              {po.approvedBy && <InfoRow label="Approved by" value={po.approvedBy.name} />}
            </DetailList>
          </CardContent>
        </Card>
      </div>

      {po.deliveryAddress && (
        <Card>
          <CardHeader><CardTitle className="text-sm">Delivery Address</CardTitle></CardHeader>
          <CardContent><p>{po.deliveryAddress}</p></CardContent>
        </Card>
      )}

      {po.paymentTerms && (
        <Card>
          <CardHeader><CardTitle className="text-sm">Payment Terms</CardTitle></CardHeader>
          <CardContent><p>{po.paymentTerms}</p></CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle>Line Items</CardTitle></CardHeader>
        <CardContent>
          <DataTable columns={itemColumns} data={po.items} rowKey={(item) => item.id} emptyTitle="No line items" />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-sm">
            Payments ({po.payments.length})
            {paid > 0 && (
              <span className="ml-2 text-sm font-normal text-muted-foreground">
                {money(paid)} paid
              </span>
            )}
          </CardTitle>
          {po.status !== 'draft' && po.status !== 'cancelled' && can('procurement.payment.manage') && (
            <Button variant="ghost" size="sm" onClick={() => navigate('/procurement/payments')}>
              Go to payments
            </Button>
          )}
        </CardHeader>
        <CardContent>
          <DataTable
            columns={paymentColumns}
            data={po.payments}
            rowKey={(p) => p.id}
            emptyTitle="No payments yet"
          />
          <p className="mt-3 text-xs text-muted-foreground">
            Partial payments are allowed — several payments can settle the same order until
            it is fully paid.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-sm">Goods Receipts ({po.goodsReceipts.length})</CardTitle></CardHeader>
        <CardContent>
          <DataTable
            columns={grColumns}
            data={po.goodsReceipts}
            rowKey={(gr) => gr.id}
            emptyTitle="No goods receipts yet"
          />
        </CardContent>
      </Card>

      {po.notes && (
        <Card>
          <CardHeader><CardTitle className="text-sm">Notes</CardTitle></CardHeader>
          <CardContent><p>{po.notes}</p></CardContent>
        </Card>
      )}

      <GoodsReceiptDialog
        open={receiveOpen}
        onOpenChange={setReceiveOpen}
        purchaseOrderId={po.id}
      />
    </div>
  );
}
