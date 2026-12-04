import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/api/client';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { PageHeader } from '@/components/layout/PageHeader';
import { DataTable, type DataTableColumn } from '@/components/DataTable';
import { StatusBadge } from '@/components/ui/status-badge';
import { Eye, Send, Trash2, Check } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useReferenceData, toSelectOptions } from '@/hooks/useReferenceData';
import { Can } from '@/components/Can';
import { formatMYR } from '@/lib/format';
import toast from '@/lib/toast';

interface PurchaseOrder {
  id: number;
  poNumber: string;
  type: string;
  status: string;
  totalAmount: number;
  grandTotal: number;
  currency: string;
  vendor: { id: number; name: string };
  items: { id: number; description: string; qty: number; unitPrice: number; receivedQty: number }[];
  payments?: { id: number; status: string; totalPaid?: number; amount?: number }[];
  requisition?: { id: number; division?: string; referenceNumber?: string | null };
  project?: { id: number; name: string };
}

function ProgressRow({
  label,
  value,
  percent,
  tone,
}: {
  label: string;
  value: string;
  percent: number;
  tone: string;
}) {
  return (
    <div className="space-y-0.5">
      <div className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
        <span>{label}</span>
        <span className="tabular-nums">{value}</span>
      </div>
      <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

export function PurchaseOrderListPage() {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { can } = useAuth();
  // Statuses come from master data so a new state added in Admin settings →
  // Reference data is filterable here without a code change.
  const { data: statusData } = useReferenceData('status_po');
  const poStatuses = toSelectOptions(statusData);

  const { data: purchaseOrders = [], isLoading } = useQuery({
    queryKey: ['purchaseOrders', search, statusFilter],
    queryFn: () => {
      const params = new URLSearchParams();
      if (search) params.set('search', search);
      if (statusFilter && statusFilter !== 'all') params.set('status', statusFilter);
      return apiClient.get(`/purchase-orders?${params}`).then((r) => r.data.data);
    },
  });

  const submitMutation = useMutation({
    mutationFn: (id: number) => apiClient.put(`/purchase-orders/${id}/submit`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['purchaseOrders'] });
      toast.success('PO submitted for approval');
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Could not submit the PO'),
  });

  const approveMutation = useMutation({
    mutationFn: (id: number) => apiClient.put(`/purchase-orders/${id}/approve`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['purchaseOrders'] });
      toast.success('PO approved');
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Could not approve the PO'),
  });

  const cancelMutation = useMutation({
    mutationFn: (id: number) => apiClient.delete(`/purchase-orders/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['purchaseOrders'] });
      toast.success('PO cancelled');
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Could not cancel the PO'),
  });

  const paidAmount = (po: PurchaseOrder) =>
    (po.payments ?? [])
      .filter((payment) => payment.status === 'paid')
      .reduce((sum, payment) => sum + Number(payment.totalPaid ?? payment.amount ?? 0), 0);

  const receivedPercent = (po: PurchaseOrder) => {
    const ordered = po.items.reduce((sum, item) => sum + item.qty, 0);
    const received = po.items.reduce((sum, item) => sum + item.receivedQty, 0);
    return ordered > 0 ? Math.min(100, Math.round((received / ordered) * 100)) : 0;
  };

  const columns: DataTableColumn<PurchaseOrder>[] = [
    {
      key: 'poNumber',
      header: 'Purchase order',
      accessor: (po) => (
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-medium">{po.poNumber}</span>
            <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
              {po.type.toUpperCase()}
            </Badge>
          </div>
          <p className="truncate text-sm">{po.vendor?.name || '—'}</p>
          <p className="truncate text-xs text-muted-foreground">
            {po.project?.name ||
              (po.requisition?.referenceNumber
                ? `Requisition ${po.requisition.referenceNumber}`
                : po.requisition
                  ? `Requisition #${po.requisition.id}`
                  : 'No project')}
            {' · '}
            {po.items.length} item{po.items.length === 1 ? '' : 's'}
          </p>
        </div>
      ),
      sortValue: (po) => po.poNumber,
      sortable: true,
      className: 'min-w-[260px]',
      headerClassName: 'min-w-[260px]',
    },
    {
      key: 'grandTotal',
      header: 'Grand Total',
      accessor: (po) => (
        <span className="tabular-nums font-medium">{formatMYR(Number(po.grandTotal))}</span>
      ),
      sortValue: (po) => Number(po.grandTotal),
      sortable: true,
    },
    {
      key: 'progress',
      header: 'Paid / received',
      accessor: (po) => {
        const total = Number(po.grandTotal) || 0;
        const paid = paidAmount(po);
        const paidPercent = total > 0 ? Math.min(100, Math.round((paid / total) * 100)) : 0;
        const received = receivedPercent(po);
        return (
          <div className="w-36 space-y-1.5">
            <ProgressRow
              label="Paid"
              value={`${paidPercent}%`}
              percent={paidPercent}
              tone="bg-emerald-500"
            />
            <ProgressRow
              label="Received"
              value={`${received}%`}
              percent={received}
              tone="bg-sky-500"
            />
          </div>
        );
      },
      sortValue: (po) => receivedPercent(po),
      sortable: true,
    },
    {
      key: 'status',
      header: 'Status',
      accessor: (po) => <StatusBadge domain="po" value={po.status} />,
      sortValue: (po) => po.status,
      sortable: true,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (po) => (
        <div className="flex justify-end gap-1">
          <Button
            variant="ghost"
            size="sm"
            title="View purchase order"
            onClick={() => navigate(`/procurement/purchase-orders/${po.id}`)}
          >
            <Eye className="h-4 w-4" />
          </Button>
          {po.status === 'draft' && can('procurement.po.manage') && (
            <Button
              variant="ghost"
              size="sm"
              title="Submit for approval"
              onClick={() => submitMutation.mutate(po.id)}
            >
              <Send className="h-4 w-4" />
            </Button>
          )}
          {po.status === 'submitted' && can('procurement.po.approve') && (
            <Button
              variant="ghost"
              size="sm"
              title="Approve purchase order"
              onClick={() => approveMutation.mutate(po.id)}
            >
              <Check className="h-4 w-4" />
            </Button>
          )}
          {['draft', 'submitted'].includes(po.status) && can('procurement.po.manage') && (
            <Button
              variant="ghost"
              size="sm"
              title="Cancel purchase order"
              onClick={() => cancelMutation.mutate(po.id)}
            >
              <Trash2 className="h-4 w-4 text-destructive" />
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title="Purchase Orders" description="Manage and track purchase orders / local orders">
        <Can permission="procurement.po.manage">
          <Button onClick={() => navigate('/procurement/purchase-orders/new')}>+ New PO</Button>
        </Can>
      </PageHeader>

      <DataTable
        columns={columns}
        data={purchaseOrders}
        loading={isLoading}
        search={{ value: search, onChange: setSearch, placeholder: 'Search POs...' }}
        filters={
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-[160px]"><SelectValue placeholder="All Status" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Status</SelectItem>
              {poStatuses.map((option) => (
                <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
        emptyTitle="No purchase orders found"
      />
    </div>
  );
}
