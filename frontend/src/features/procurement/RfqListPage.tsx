import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { FormDialog } from '@/components/ui/form-dialog';
import { Label } from '@/components/ui/label';
import { DateTimePicker } from '@/components/ui/date-time-picker';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { PageHeader } from '@/components/layout/PageHeader';
import { Can } from '@/components/Can';
import { useAuth } from '@/hooks/useAuth';
import { DataTable, type DataTableColumn } from '@/components/DataTable';
import { StatusBadge } from '@/components/ui/status-badge';
import { Plus, Eye, Send, Trash2, Search, ChevronRight } from 'lucide-react';
import toast from '@/lib/toast';
import { formatMYR } from '@/lib/format';
import { useReferenceData, toSelectOptions } from '@/hooks/useReferenceData';
import {
  SourcePickerDialog,
  type SourceSelection,
} from '@/features/procurement/SourcePickerDialog';

interface RfqItem {
  id: number;
  description: string;
  specification?: string;
  qty: number;
  uom?: string;
}

interface Rfq {
  id: number;
  rfqNumber: string;
  title: string;
  description?: string;
  type: string;
  status: string;
  closingDate?: string;
  issueDate?: string;
  requisition?: {
    id: number;
    division?: string;
    totalEstimatedCost?: number;
    referenceNumber?: string | null;
  };
  items: RfqItem[];
  quotations: { id: number; vendorId: number; quotedAmount: number; status: string; isAwarded: boolean }[];
}

/**
 * Minimal shape of an approved requisition used to seed the RFQ form.
 * Approved requisitions that already produced an RFQ (or chose direct
 * purchase) are filtered out of the picker.
 */
interface SourceRequisition {
  id: number;
  referenceNumber?: string | null;
  purpose?: string | null;
  division?: string;
  totalEstimatedCost?: number;
  sourcingMethod?: 'rfq' | 'direct_purchase';
  budgetLineItem?: { id: number; category: string; description: string } | null;
  items: {
    id: number;
    description: string;
    qty: number;
    unitPrice: number;
    uom: string | null;
    remark: string | null;
  }[];
}

const emptyItem = { description: '', specification: '', qty: 1, uom: '' };

export function RfqListPage() {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [closingDate, setClosingDate] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [selectedRequisition, setSelectedRequisition] = useState<SourceRequisition | null>(null);
  const [sourcePickerOpen, setSourcePickerOpen] = useState(false);
  const [createItems, setCreateItems] = useState<{ description: string; specification: string; qty: number; uom: string }[]>([
    { ...emptyItem },
  ]);

  useEffect(() => {
    if (!isCreateOpen) return;
    // A fresh dialog never inherits the previous draft.
    setClosingDate('');
    setTitle('');
    setDescription('');
    setSelectedRequisition(null);
    setSourcePickerOpen(false);
    setCreateItems([{ ...emptyItem }]);
  }, [isCreateOpen]);

  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { can } = useAuth();

  const { data: uomOptions } = useReferenceData('uom');
  // Statuses and the RFQ type both live in master data, so the filter and the
  // create form read the same list the API validates against.
  const { data: rfqStatusData } = useReferenceData('status_rfq');
  const rfqStatuses = toSelectOptions(rfqStatusData);
  const { data: procurementTypeData } = useReferenceData('procurement_type');
  const procurementTypes = toSelectOptions(procurementTypeData);

  const { data: rfqs = [], isLoading } = useQuery({
    queryKey: ['rfqs', search, statusFilter],
    queryFn: () => {
      const params = new URLSearchParams();
      if (search) params.set('search', search);
      if (statusFilter && statusFilter !== 'all') params.set('status', statusFilter);
      return apiClient.get(`/rfq?${params}`).then((r) => r.data.data);
    },
  });

  /** Loads the requisition's lines into the editor; everything stays editable. */
  const handleSourcePicked = (selection: SourceSelection) => {
    if (selection.kind !== 'requisition') return;
    const requisition = selection.requisition as unknown as SourceRequisition;

    setSelectedRequisition(requisition);
    setCreateItems(
      requisition.items?.length
        ? requisition.items.map((item) => ({
            description: item.description,
            specification: item.remark ?? '',
            qty: item.qty,
            uom: item.uom ?? '',
          }))
        : [{ ...emptyItem }]
    );

    const ref = requisition.referenceNumber ?? `#${requisition.id}`;
    if (!title.trim()) {
      setTitle(
        requisition.purpose?.trim()
          ? requisition.purpose.trim().slice(0, 120)
          : `Request for quotation — ${ref}`
      );
    }
    if (!description.trim() && requisition.purpose) {
      setDescription(requisition.purpose);
    }
  };

  const createMutation = useMutation({
    mutationFn: (data: any) => apiClient.post('/rfq', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['rfqs'] });
      setIsCreateOpen(false);
      toast.success('RFQ created successfully');
    },
    onError: (err: any) => {
      const detail = err?.response?.data?.errors
        ? Object.values(err.response.data.errors).flat().join(' · ')
        : null;
      toast.error(err?.response?.data?.error || detail || 'Failed to create RFQ');
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (id: number) => apiClient.delete(`/rfq/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['rfqs'] });
      toast.success('RFQ cancelled');
    },
  });

  const handleCreate = (e: React.FormEvent<HTMLFormElement>) => {
    const formData = new FormData(e.currentTarget);
    const items = createItems
      .filter((item) => item.description.trim())
      .map((item) => ({
        description: item.description.trim(),
        specification: item.specification.trim() || null,
        qty: item.qty || 1,
        uom: item.uom || null,
      }));

    if (!title.trim()) {
      toast.error('Enter an RFQ title');
      return;
    }
    if (items.length === 0) {
      toast.error('Add at least one item — pick a requisition or enter items manually');
      return;
    }

    createMutation.mutate({
      requisitionId: selectedRequisition?.id ?? null,
      title: title.trim(),
      description: description.trim() || null,
      type: formData.get('type') || 'material',
      // DateTimePicker yields "YYYY-MM-DDTHH:mm"; the API validates ISO 8601.
      closingDate: closingDate ? new Date(closingDate).toISOString() : null,
      items,
    });
  };

  const addItem = () => setCreateItems([...createItems, { description: '', specification: '', qty: 1, uom: '' }]);
  const updateItem = (index: number, field: string, value: any) => {
    const updated = [...createItems];
    (updated[index] as any)[field] = field === 'qty' ? parseInt(value) || 1 : value;
    setCreateItems(updated);
  };
  const removeItem = (index: number) => setCreateItems(createItems.filter((_, i) => i !== index));

  const columns: DataTableColumn<Rfq>[] = [
    {
      key: 'rfqNumber',
      header: 'RFQ',
      accessor: (rfq) => (
        <div className="min-w-0 space-y-1">
          <span className="font-mono text-sm font-medium">{rfq.rfqNumber}</span>
          <p className="truncate text-sm">{rfq.title}</p>
          <p className="truncate text-xs text-muted-foreground">
            {rfq.requisition
              ? `Requisition ${rfq.requisition.referenceNumber ?? `#${rfq.requisition.id}`}`
              : 'Standalone RFQ'}
          </p>
        </div>
      ),
      sortValue: (rfq) => rfq.rfqNumber,
      sortable: true,
      className: 'min-w-[260px]',
      headerClassName: 'min-w-[260px]',
    },
    {
      key: 'type',
      header: 'Type',
      accessor: (rfq) => <Badge variant="outline">{rfq.type}</Badge>,
      sortValue: (rfq) => rfq.type,
      sortable: true,
    },
    {
      key: 'items',
      header: 'Items',
      accessor: (rfq) => rfq.items.length,
      sortable: true,
    },
    {
      key: 'quotations',
      header: 'Quotations',
      accessor: (rfq) => rfq.quotations.length,
      sortable: true,
    },
    {
      key: 'closingDate',
      header: 'Closing Date',
      accessor: (rfq) => (rfq.closingDate ? new Date(rfq.closingDate).toLocaleDateString() : '-'),
      sortValue: (rfq) => (rfq.closingDate ? new Date(rfq.closingDate).getTime() : null),
      sortable: true,
    },
    {
      key: 'status',
      header: 'Status',
      accessor: (rfq) => <StatusBadge domain="rfq" value={rfq.status} />,
      sortValue: (rfq) => rfq.status,
      sortable: true,
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (rfq) => (
        <div className="flex gap-1">
          <Button
            variant="ghost"
            size="sm"
            title="View RFQ and quotations"
            onClick={() => navigate(`/procurement/rfq/${rfq.id}`)}
          >
            <Eye className="h-4 w-4" />
          </Button>
          {rfq.status === 'draft' && can('procurement.rfq.manage') && (
            <Button
              variant="ghost"
              size="sm"
              title="Open to choose vendors and send"
              onClick={() => navigate(`/procurement/rfq/${rfq.id}`)}
            >
              <Send className="h-4 w-4" />
            </Button>
          )}
          {rfq.status === 'draft' && can('procurement.rfq.manage') && (
            <Button
              variant="ghost"
              size="sm"
              title="Cancel RFQ"
              onClick={() => cancelMutation.mutate(rfq.id)}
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
      <PageHeader title="Request for Quotation" description="Manage RFQs and vendor quotations">
        <Can permission="procurement.rfq.manage">
          <Button onClick={() => setIsCreateOpen(true)}>
            <Plus className="mr-2 h-4 w-4" /> Create RFQ
          </Button>
        </Can>
      </PageHeader>

      <FormDialog
        open={isCreateOpen}
        onOpenChange={setIsCreateOpen}
        title="Create RFQ"
        description="Start from an approved requisition or enter the items manually"
        maxWidth="xl"
        onSubmit={handleCreate}
        submitLabel="Create RFQ"
        isSubmitting={createMutation.isPending}
      >
        <div className="space-y-2">
          <Label>Source requisition</Label>
          {selectedRequisition ? (
            <div className="rounded-md border px-3 py-2.5 dark:border-gray-700">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
                  <span className="font-mono text-xs font-medium">
                    {selectedRequisition.referenceNumber ?? `#${selectedRequisition.id}`}
                  </span>
                  <span className="truncate text-muted-foreground">
                    {selectedRequisition.purpose || selectedRequisition.division || 'Requisition'}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-sm font-medium tabular-nums">
                    {formatMYR(selectedRequisition.totalEstimatedCost ?? 0)}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setSourcePickerOpen(true)}
                  >
                    Change
                  </Button>
                </div>
              </div>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
                <span>Division: {selectedRequisition.division || '—'}</span>
                {selectedRequisition.budgetLineItem && (
                  <span>
                    Budget line: {selectedRequisition.budgetLineItem.category} —{' '}
                    {selectedRequisition.budgetLineItem.description}
                  </span>
                )}
                <span>Items preloaded — edit them below.</span>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setSourcePickerOpen(true)}
              className="flex w-full items-center justify-between rounded-md border border-dashed px-3 py-3 text-sm transition-colors hover:bg-muted/40 dark:border-gray-700"
            >
              <span className="flex items-center gap-2 text-muted-foreground">
                <Search className="h-4 w-4" />
                Browse approved requisitions
                <span className="hidden text-xs sm:inline">
                  — search, filter and preload their items
                </span>
              </span>
              <ChevronRight className="h-4 w-4 text-muted-foreground" />
            </button>
          )}
          <p className="text-xs text-muted-foreground">
            Items are copied from the requisition, then remain fully editable — adjust
            quantities or specifications and add or remove lines before sending.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div className="col-span-2">
            <Label>Title *</Label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Supply of 20 engineering laptops"
              required
            />
          </div>
          <div><Label>Type</Label>
            <Select name="type" defaultValue="material">
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {procurementTypes.map((option) => (
                  <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div><Label>Closing Date</Label><DateTimePicker value={closingDate} onChange={setClosingDate} /></div>
          <div className="col-span-2">
            <Label>Description</Label>
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              placeholder="Scope, delivery expectations, evaluation notes"
            />
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-2">
            <Label>
              Items
              {selectedRequisition && (
                <span className="ml-2 text-xs font-normal text-muted-foreground">
                  preloaded from {selectedRequisition.referenceNumber ?? `#${selectedRequisition.id}`} — edit as needed
                </span>
              )}
            </Label>
            <Button type="button" variant="outline" size="sm" onClick={addItem}>+ Add Item</Button>
          </div>
          <div className="space-y-2">
            {createItems.map((item, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-end">
                <div className="col-span-4"><Label className="text-xs">Description</Label>
                  <Input value={item.description} onChange={(e) => updateItem(idx, 'description', e.target.value)} required />
                </div>
                <div className="col-span-3"><Label className="text-xs">Specification</Label>
                  <Input value={item.specification} onChange={(e) => updateItem(idx, 'specification', e.target.value)} />
                </div>
                <div className="col-span-2"><Label className="text-xs">Qty</Label>
                  <Input type="number" value={item.qty} onChange={(e) => updateItem(idx, 'qty', e.target.value)} min={1} />
                </div>
                <div className="col-span-2"><Label className="text-xs">UoM</Label>
                  <Select value={item.uom} onValueChange={(v) => updateItem(idx, 'uom', v)}>
                    <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
                    <SelectContent>
                      {toSelectOptions(uomOptions).map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="col-span-1">
                  {createItems.length > 1 && (
                    <Button type="button" variant="ghost" size="sm" onClick={() => removeItem(idx)} className="text-destructive">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </FormDialog>

      <DataTable
        columns={columns}
        data={rfqs}
        loading={isLoading}
        search={{ value: search, onChange: setSearch, placeholder: 'Search RFQs...' }}
        filters={
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-[160px]"><SelectValue placeholder="All Status" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Status</SelectItem>
              {rfqStatuses.map((option) => (
                <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
        emptyTitle="No RFQs found"
      />

      <SourcePickerDialog
        open={sourcePickerOpen}
        onOpenChange={setSourcePickerOpen}
        mode="rfq-requisition"
        onSelect={handleSourcePicked}
      />
    </div>
  );
}
