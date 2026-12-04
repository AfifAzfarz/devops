import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/api/client';
import { useAuth } from '@/hooks/useAuth';
import { useReferenceData, toSelectOptions } from '@/hooks/useReferenceData';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { PageHeader } from '@/components/layout/PageHeader';
import { DataTable, type DataTableColumn } from '@/components/DataTable';
import { StatusBadge } from '@/components/ui/status-badge';
import { Plus, Printer, Trash2, PackageOpen } from 'lucide-react';
import { Can } from '@/components/Can';
import { GoodsReceiptDialog } from '@/features/procurement/GoodsReceiptDialog';
import toast from '@/lib/toast';
import { finishPrint, loadCompanyIdentity, openPrintWindow } from '@/lib/printDocument';
import { buildGoodsReceiptHtml } from '@/features/procurement/printTemplates';

interface GoodsReceipt {
  id: number;
  grnNumber: string;
  receivedDate: string;
  status: string;
  inspectionNotes?: string;
  inspectedBy?: string | null;
  purchaseOrder: { id: number; poNumber: string; vendor?: { name: string } };
  items: {
    id: number;
    description: string;
    orderedQty: number;
    receivedQty: number;
    acceptedQty: number;
    rejectedQty: number;
  }[];
}

export function GoodsReceiptListPage() {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const queryClient = useQueryClient();
  const { can } = useAuth();
  // Statuses are master data (Admin settings → Reference data), so a new GRN
  // state can be introduced without editing this filter.
  const { data: statusData } = useReferenceData('status_grn');
  const grnStatuses = toSelectOptions(statusData);

  const { data: receipts = [], isLoading } = useQuery({
    queryKey: ['goodsReceipts', search, statusFilter],
    queryFn: () => {
      const params = new URLSearchParams();
      if (search) params.set('search', search);
      if (statusFilter && statusFilter !== 'all') params.set('status', statusFilter);
      return apiClient.get(`/goods-receipts?${params}`).then((r) => r.data.data);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => apiClient.delete(`/goods-receipts/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['goodsReceipts'] });
      toast.success('Goods receipt cancelled');
    },
  });

  const handlePrint = async (receipt: GoodsReceipt) => {
    const printWindow = openPrintWindow();
    if (!printWindow) return;
    const company = await loadCompanyIdentity();
    finishPrint(printWindow, `Goods Receipt ${receipt.grnNumber}`, buildGoodsReceiptHtml(receipt, company));
  };

  const columns: DataTableColumn<GoodsReceipt>[] = [
    {
      key: 'grnNumber',
      header: 'Goods receipt',
      accessor: (gr) => (
        <div className="min-w-0 space-y-1">
          <span className="font-mono text-sm font-medium">{gr.grnNumber}</span>
          <p className="truncate text-sm">
            {gr.purchaseOrder?.vendor?.name || 'No vendor'}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {gr.purchaseOrder?.poNumber || '—'} · {gr.items.length} item
            {gr.items.length === 1 ? '' : 's'}
          </p>
        </div>
      ),
      sortValue: (gr) => gr.grnNumber,
      sortable: true,
      className: 'min-w-[240px]',
      headerClassName: 'min-w-[240px]',
    },
    {
      key: 'receipt',
      header: 'Received / accepted',
      accessor: (gr) => {
        const ordered = gr.items.reduce((sum, item) => sum + item.orderedQty, 0);
        const received = gr.items.reduce((sum, item) => sum + item.receivedQty, 0);
        const accepted = gr.items.reduce((sum, item) => sum + item.acceptedQty, 0);
        const percent = ordered > 0 ? Math.min(100, Math.round((accepted / ordered) * 100)) : 0;
        return (
          <div className="w-36 space-y-1">
            <div className="flex items-center justify-between text-[10px] text-muted-foreground">
              <span>Accepted</span>
              <span className="tabular-nums">
                {accepted} / {ordered}
              </span>
            </div>
            <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-emerald-500"
                style={{ width: `${percent}%` }}
              />
            </div>
            <p className="text-[10px] text-muted-foreground">{received} received in this note</p>
          </div>
        );
      },
      sortValue: (gr) => gr.items.length,
      sortable: true,
    },
    {
      key: 'receivedDate',
      header: 'Received Date',
      accessor: (gr) => new Date(gr.receivedDate).toLocaleDateString(),
      sortValue: (gr) => new Date(gr.receivedDate).getTime(),
      sortable: true,
    },
    {
      key: 'status',
      header: 'Status',
      accessor: (gr) => <StatusBadge domain="grn" value={gr.status} />,
      sortValue: (gr) => gr.status,
      sortable: true,
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (gr) => (
        <div className="flex justify-end gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => handlePrint(gr)}
            title="Print goods receipt note"
          >
            <Printer className="h-4 w-4" />
          </Button>
          {gr.status === 'pending' && can('procurement.grn.manage') && (
            <Button
              variant="ghost"
              size="sm"
              title="Cancel goods receipt"
              onClick={() => deleteMutation.mutate(gr.id)}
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
      <PageHeader title="Goods Receipts" description="Track material deliveries and inspections">
        <Can permission="procurement.grn.manage">
          <Button onClick={() => setIsCreateOpen(true)}>
            <Plus className="mr-2 h-4 w-4" /> New Goods Receipt
          </Button>
        </Can>
      </PageHeader>

      <DataTable
        columns={columns}
        data={receipts}
        loading={isLoading}
        search={{ value: search, onChange: setSearch, placeholder: 'Search GRNs...' }}
        filters={
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-[160px]"><SelectValue placeholder="All Status" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Status</SelectItem>
              {grnStatuses.map((option) => (
                <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
        emptyIcon={PackageOpen}
        emptyTitle="No goods receipts found"
      />

      <GoodsReceiptDialog open={isCreateOpen} onOpenChange={setIsCreateOpen} />
    </div>
  );
}
