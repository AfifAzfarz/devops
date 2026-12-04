import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/api/client';
import { useReferenceData, toSelectOptions } from '@/hooks/useReferenceData';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { FormDialog } from '@/components/ui/form-dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { PageHeader } from '@/components/layout/PageHeader';
import { Can } from '@/components/Can';
import { useAuth } from '@/hooks/useAuth';
import { DataTable, type DataTableColumn } from '@/components/DataTable';
import { StatusBadge } from '@/components/ui/status-badge';
import { RichListBox } from '@/components/ui/rich-listbox';
import {
  Plus,
  Eye,
  Send,
  Trash2,
  Check,
  Paperclip,
  Loader2,
  X,
  Building2,
  FolderKanban,
  Ban,
} from 'lucide-react';
import toast from '@/lib/toast';
import { formatMYR } from '@/lib/format';
import { cn } from '@/lib/utils';

interface DirectPurchaseAttachment {
  name: string;
  url: string;
  path?: string;
  size?: number;
  mimeType?: string;
  kind?: 'quotation' | 'receipt' | 'other';
}

interface DirectPurchase {
  id: number;
  referenceNumber: string;
  description: string;
  division?: string | null;
  amount: number;
  taxAmount: number;
  grandTotal: number;
  currency: string;
  status: string;
  invoiceNumber?: string | null;
  vendor?: { id: number; name: string } | null;
  vendorName?: string | null;
  project?: { id: number; name: string } | null;
  requestedBy?: { id: number; name: string };
  metadata?: { attachments?: DirectPurchaseAttachment[] } | null;
}

type VendorMode = 'registered' | 'manual' | 'none';

const NONE = 'none';

export function DirectPurchaseListPage() {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [isCreateOpen, setIsCreateOpen] = useState(false);

  const [vendorMode, setVendorMode] = useState<VendorMode>('registered');
  const [vendorId, setVendorId] = useState(NONE);
  const [division, setDivision] = useState(NONE);
  const [projectId, setProjectId] = useState(NONE);
  const [amount, setAmount] = useState('');
  const [taxAmount, setTaxAmount] = useState('0');
  const [quotationFiles, setQuotationFiles] = useState<DirectPurchaseAttachment[]>([]);
  const [receiptFiles, setReceiptFiles] = useState<DirectPurchaseAttachment[]>([]);
  const [uploadingKind, setUploadingKind] = useState<'quotation' | 'receipt' | null>(null);
  const [openPurchase, setOpenPurchase] = useState<DirectPurchase | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();

  const queryClient = useQueryClient();
  const { can } = useAuth();
  const { data: statusData } = useReferenceData('status_direct_purchase');
  const directPurchaseStatuses = toSelectOptions(statusData);
  const { data: divisionData } = useReferenceData('division');
  const divisionOptions = toSelectOptions(divisionData);

  useEffect(() => {
    if (!isCreateOpen) return;
    setVendorMode('registered');
    setVendorId(NONE);
    setDivision(NONE);
    setProjectId(NONE);
    setAmount('');
    setTaxAmount('0');
    setQuotationFiles([]);
    setReceiptFiles([]);
  }, [isCreateOpen]);

  const { data: purchases = [], isLoading } = useQuery({
    queryKey: ['directPurchases', search, statusFilter],
    queryFn: () => {
      const params = new URLSearchParams();
      if (search) params.set('search', search);
      if (statusFilter && statusFilter !== 'all') params.set('status', statusFilter);
      return apiClient.get(`/direct-purchases?${params}`).then((r) => r.data.data);
    },
  });

  // Notifications deep-link to `?open=<id>` — open that purchase's record.
  useEffect(() => {
    const open = searchParams.get('open');
    if (!open || purchases.length === 0) return;
    const found = (purchases as DirectPurchase[]).find(
      (purchase) => String(purchase.id) === open
    );
    if (found) setOpenPurchase(found);
    const next = new URLSearchParams(searchParams);
    next.delete('open');
    setSearchParams(next, { replace: true });
  }, [searchParams, purchases, setSearchParams]);

  const { data: vendors = [] } = useQuery({
    queryKey: ['vendors', 'for-direct-purchase'],
    queryFn: async () => {
      const res = await apiClient.get('/vendors', { params: { limit: 500 } });
      return (res.data.data ?? []) as {
        id: number;
        name: string;
        email?: string | null;
        category?: string | null;
      }[];
    },
    enabled: isCreateOpen,
  });

  const { data: projects = [] } = useQuery({
    queryKey: ['projects', 'for-direct-purchase'],
    queryFn: async () => {
      const res = await apiClient.get('/projects', { params: { limit: 200 } });
      return (res.data.data ?? []) as {
        id: number;
        name: string;
        status?: string;
        projectType?: { id: number; name: string } | null;
      }[];
    },
    enabled: isCreateOpen,
  });

  const createMutation = useMutation({
    mutationFn: (data: any) => apiClient.post('/direct-purchases', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['directPurchases'] });
      setIsCreateOpen(false);
      toast.success('Direct purchase created');
    },
    onError: (err: any) =>
      toast.error(err.response?.data?.error || 'Failed to create direct purchase'),
  });

  const submitMutation = useMutation({
    mutationFn: (id: number) => apiClient.put(`/direct-purchases/${id}/submit`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['directPurchases'] });
      toast.success('Submitted for approval');
    },
  });

  const approveMutation = useMutation({
    mutationFn: (id: number) => apiClient.put(`/direct-purchases/${id}/approve`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['directPurchases'] });
      toast.success('Direct purchase approved');
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (id: number) => apiClient.delete(`/direct-purchases/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['directPurchases'] });
      toast.success('Direct purchase cancelled');
    },
  });

  /** Uploads quotation/receipt scans through the shared quotation uploader. */
  const uploadFiles = async (kind: 'quotation' | 'receipt', files: FileList) => {
    setUploadingKind(kind);
    try {
      const formData = new FormData();
      Array.from(files).forEach((file) => formData.append('files', file));
      const res = await apiClient.post('/upload/quotation', formData);
      const uploaded = ((res.data?.data ?? []) as Omit<DirectPurchaseAttachment, 'kind'>[]).map(
        (file) => ({ ...file, kind })
      );
      const append = (previous: DirectPurchaseAttachment[]) =>
        [...previous, ...uploaded].slice(0, 5);
      if (kind === 'quotation') setQuotationFiles(append);
      else setReceiptFiles(append);
      toast.success(`${uploaded.length} file(s) attached`);
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Could not upload the file');
    } finally {
      setUploadingKind(null);
    }
  };

  const handleCreate = (e: React.FormEvent<HTMLFormElement>) => {
    const formData = new FormData(e.currentTarget);
    const manualVendorName = String(formData.get('vendorName') ?? '').trim();
    const base = Number(amount) || 0;
    const tax = Number(taxAmount) || 0;

    createMutation.mutate({
      description: String(formData.get('description') ?? '').trim(),
      vendorId:
        vendorMode === 'registered' && vendorId !== NONE ? Number(vendorId) : null,
      vendorName: vendorMode === 'manual' ? manualVendorName || null : null,
      division: division === NONE ? null : division,
      projectId: projectId === NONE ? null : Number(projectId),
      invoiceNumber: String(formData.get('invoiceNumber') ?? '').trim() || null,
      amount: base,
      taxAmount: tax,
      grandTotal: base + tax,
      attachments: [...quotationFiles, ...receiptFiles],
    });
  };

  const total = (Number(amount) || 0) + (Number(taxAmount) || 0);
  const divisionLabel = (value?: string | null) =>
    divisionOptions.find((option) => option.value === value)?.label ?? value ?? '-';

  const columns: DataTableColumn<DirectPurchase>[] = [
    {
      key: 'referenceNumber',
      header: 'Direct purchase',
      accessor: (dp) => (
        <div className="min-w-0 space-y-1">
          <span className="font-mono text-sm font-medium">{dp.referenceNumber}</span>
          <p className="truncate text-sm">{dp.description}</p>
          <p className="truncate text-xs text-muted-foreground">
            {dp.vendor?.name || dp.vendorName || 'No vendor'}
            {dp.invoiceNumber ? ` · Invoice ${dp.invoiceNumber}` : ''}
          </p>
        </div>
      ),
      sortValue: (dp) => dp.referenceNumber,
      sortable: true,
      className: 'min-w-[280px]',
      headerClassName: 'min-w-[280px]',
    },
    {
      key: 'division',
      header: 'Department',
      accessor: (dp) => divisionLabel(dp.division),
      sortValue: (dp) => dp.division ?? '',
      sortable: true,
    },
    {
      key: 'grandTotal',
      header: 'Grand Total',
      accessor: (dp) => (
        <span className="tabular-nums">{formatMYR(Number(dp.grandTotal))}</span>
      ),
      sortValue: (dp) => Number(dp.grandTotal),
      sortable: true,
    },
    {
      key: 'attachments',
      header: 'Documents',
      accessor: (dp) => {
        const count = dp.metadata?.attachments?.length ?? 0;
        return count > 0 ? (
          <span className="inline-flex items-center gap-1 text-sm">
            <Paperclip className="h-3.5 w-3.5 text-muted-foreground" />
            {count}
          </span>
        ) : (
          <span className="text-muted-foreground">-</span>
        );
      },
    },
    {
      key: 'project',
      header: 'Project',
      accessor: (dp) => dp.project?.name || <span className="text-muted-foreground">-</span>,
    },
    {
      key: 'status',
      header: 'Status',
      accessor: (dp) => <StatusBadge domain="directPurchase" value={dp.status} />,
      sortValue: (dp) => dp.status,
      sortable: true,
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (dp) => (
        <div className="flex justify-end gap-1">
          <Button
            variant="ghost"
            size="sm"
            title="View direct purchase"
            onClick={() => setOpenPurchase(dp)}
          >
            <Eye className="h-4 w-4" />
          </Button>
          {dp.status === 'draft' && can('procurement.po.manage') && (
            <Button
              variant="ghost"
              size="sm"
              title="Submit for approval"
              onClick={() => submitMutation.mutate(dp.id)}
            >
              <Send className="h-4 w-4" />
            </Button>
          )}
          {dp.status === 'submitted' && can('procurement.po.approve') && (
            <Button
              variant="ghost"
              size="sm"
              title="Approve direct purchase"
              onClick={() => approveMutation.mutate(dp.id)}
            >
              <Check className="h-4 w-4" />
            </Button>
          )}
          {['draft', 'submitted'].includes(dp.status) && can('procurement.po.manage') && (
            <Button
              variant="ghost"
              size="sm"
              title="Cancel direct purchase"
              onClick={() => cancelMutation.mutate(dp.id)}
            >
              <Trash2 className="h-4 w-4 text-destructive" />
            </Button>
          )}
        </div>
      ),
    },
  ];

  const renderAttachments = (
    kind: 'quotation' | 'receipt',
    files: DirectPurchaseAttachment[],
    setFiles: (next: DirectPurchaseAttachment[]) => void
  ) => (
    <div className="space-y-2">
      <Label>{kind === 'quotation' ? 'Quotation' : 'Receipt / invoice'}</Label>
      <label
        className={cn(
          'flex cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed px-3 py-2.5 text-xs text-muted-foreground transition-colors hover:bg-muted/40 dark:border-gray-700',
          (uploadingKind === kind || files.length >= 5) && 'pointer-events-none opacity-60'
        )}
      >
        {uploadingKind === kind ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Paperclip className="h-4 w-4" />
        )}
        {uploadingKind === kind
          ? 'Uploading…'
          : files.length >= 5
            ? 'Maximum 5 files'
            : 'Attach PDF, image or Word document'}
        <input
          type="file"
          multiple
          accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx"
          className="hidden"
          disabled={uploadingKind === kind || files.length >= 5}
          onChange={(event) => {
            if (event.target.files?.length) void uploadFiles(kind, event.target.files);
            event.target.value = '';
          }}
        />
      </label>
      {files.map((file, index) => (
        <div
          key={`${file.url}-${index}`}
          className="flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs dark:border-gray-700"
        >
          <a
            href={file.url}
            target="_blank"
            rel="noopener noreferrer"
            className="truncate text-primary hover:underline"
          >
            {file.name}
          </a>
          <button
            type="button"
            className="text-muted-foreground hover:text-destructive"
            onClick={() => setFiles(files.filter((_, i) => i !== index))}
            aria-label={`Remove ${file.name}`}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );

  return (
    <div className="space-y-6">
      <PageHeader title="Direct Purchases" description="Quick purchases that bypass the RFQ process">
        <Can permission="procurement.po.manage">
          <Button onClick={() => setIsCreateOpen(true)}>
            <Plus className="mr-2 h-4 w-4" /> New Direct Purchase
          </Button>
        </Can>
      </PageHeader>

      <FormDialog
        open={isCreateOpen}
        onOpenChange={setIsCreateOpen}
        title="Create Direct Purchase"
        description="A quote-backed purchase outside the RFQ process"
        maxWidth="xl"
        onSubmit={handleCreate}
        submitLabel="Create"
        isSubmitting={createMutation.isPending}
      >
        <div className="space-y-2">
          <Label>Description *</Label>
          <Textarea
            name="description"
            required
            rows={2}
            placeholder="What is being bought and why, e.g. Replacement SSD for finance laptops"
          />
        </div>

        <div className="space-y-2">
          <Label>Vendor</Label>
          <div className="inline-flex rounded-md border border-border/60 p-0.5">
            {(
              [
                { value: 'registered', label: 'Registered' },
                { value: 'manual', label: 'Manual entry' },
                { value: 'none', label: 'Not specified' },
              ] as { value: VendorMode; label: string }[]
            ).map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setVendorMode(option.value)}
                className={cn(
                  'rounded px-3 py-1.5 text-sm transition-colors',
                  vendorMode === option.value
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-muted'
                )}
              >
                {option.label}
              </button>
            ))}
          </div>

          {vendorMode === 'registered' && (
            <RichListBox
              value={vendorId}
              onChange={setVendorId}
              placeholder="Select a registered vendor"
              searchPlaceholder="Search vendors by name, email or category…"
              emptyMessage="No vendors found."
              items={[
                { value: NONE, label: 'No vendor selected', icon: Ban },
                ...vendors.map((vendor) => ({
                  value: String(vendor.id),
                  label: vendor.name,
                  description:
                    [vendor.email, vendor.category].filter(Boolean).join(' · ') ||
                    undefined,
                  icon: Building2,
                })),
              ]}
            />
          )}
          {vendorMode === 'manual' && (
            <Input name="vendorName" placeholder="e.g. Kedai Komputer Jaya" />
          )}
          {vendorMode === 'none' && (
            <p className="text-xs text-muted-foreground">
              No vendor will be recorded on this purchase.
            </p>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label>Department</Label>
            <Select value={division} onValueChange={setDivision}>
              <SelectTrigger>
                <SelectValue placeholder="Select the requesting department" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Not specified</SelectItem>
                {divisionOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Project</Label>
            <RichListBox
              value={projectId}
              onChange={setProjectId}
              placeholder="Charge to a project (optional)"
              searchPlaceholder="Search projects…"
              emptyMessage="No projects found."
              items={[
                { value: NONE, label: 'No project', icon: Ban },
                ...projects.map((project) => ({
                  value: String(project.id),
                  label: project.name,
                  description:
                    [
                      project.projectType?.name,
                      project.status?.replace(/_/g, ' '),
                    ]
                      .filter(Boolean)
                      .join(' · ') || undefined,
                  icon: FolderKanban,
                })),
              ]}
            />
          </div>
          <div className="space-y-2">
            <Label>Invoice number</Label>
            <Input name="invoiceNumber" placeholder="e.g. INV-2026-0042" />
          </div>
          <div className="space-y-2">
            <Label>Currency</Label>
            <Input value="MYR" disabled />
          </div>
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
        </div>

        <div className="flex items-center justify-between rounded-md border px-3 py-2 text-sm dark:border-gray-700">
          <span className="text-muted-foreground">Grand total</span>
          <span className="font-semibold tabular-nums">{formatMYR(total)}</span>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          {renderAttachments('quotation', quotationFiles, setQuotationFiles)}
          {renderAttachments('receipt', receiptFiles, setReceiptFiles)}
        </div>
      </FormDialog>

      <FormDialog
        open={openPurchase !== null}
        onOpenChange={(open) => !open && setOpenPurchase(null)}
        title={`Direct purchase ${openPurchase?.referenceNumber ?? ''}`}
        description="Record — read-only"
        maxWidth="lg"
        onSubmit={() => setOpenPurchase(null)}
        footer={
          <div className="flex justify-end pt-2">
            <Button type="button" onClick={() => setOpenPurchase(null)}>
              Close
            </Button>
          </div>
        }
      >
        {openPurchase && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <StatusBadge domain="directPurchase" value={openPurchase.status} />
              <span className="text-2xl font-bold tabular-nums">
                {formatMYR(Number(openPurchase.grandTotal))}
              </span>
            </div>
            <p className="text-sm">{openPurchase.description}</p>
            <div className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Vendor</p>
                <p>{openPurchase.vendor?.name || openPurchase.vendorName || '—'}</p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wide text-muted-foreground">
                  Department
                </p>
                <p>{divisionLabel(openPurchase.division)}</p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Project</p>
                <p>{openPurchase.project?.name || '—'}</p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Invoice</p>
                <p>{openPurchase.invoiceNumber || '—'}</p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Amount</p>
                <p className="tabular-nums">{formatMYR(Number(openPurchase.amount))}</p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Tax</p>
                <p className="tabular-nums">{formatMYR(Number(openPurchase.taxAmount))}</p>
              </div>
            </div>
            {(openPurchase.metadata?.attachments?.length ?? 0) > 0 && (
              <div className="space-y-1 rounded-md border px-3 py-2 text-sm dark:border-gray-700">
                <p className="text-xs uppercase tracking-wide text-muted-foreground">
                  Documents
                </p>
                {openPurchase.metadata!.attachments!.map((file, index) => (
                  <a
                    key={`${file.url}-${index}`}
                    href={file.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-2 text-primary hover:underline"
                  >
                    <Paperclip className="h-3.5 w-3.5" />
                    {file.name}
                  </a>
                ))}
              </div>
            )}
          </div>
        )}
      </FormDialog>

      <DataTable
        columns={columns}
        data={purchases}
        loading={isLoading}
        search={{ value: search, onChange: setSearch, placeholder: 'Search direct purchases...' }}
        filters={
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-[160px]"><SelectValue placeholder="All Status" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Status</SelectItem>
              {directPurchaseStatuses.map((option) => (
                <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
        emptyTitle="No direct purchases found"
      />
    </div>
  );
}
