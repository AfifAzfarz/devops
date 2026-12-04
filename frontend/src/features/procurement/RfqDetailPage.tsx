import { useEffect, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/api/client';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useReferenceData, toSelectOptions } from '@/hooks/useReferenceData';
import { FormDialog } from '@/components/ui/form-dialog';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { StatusBadge } from '@/components/ui/status-badge';
import { InfoRow, DetailList } from '@/components/info-row';
import { DataTable, type DataTableColumn } from '@/components/DataTable';
import {
  ArrowLeft,
  Award,
  ChevronDown,
  Copy,
  Link2,
  Loader2,
  Plus,
  Printer,
  Send,
  ShoppingCart,
  Trash2,
} from 'lucide-react';
import toast from '@/lib/toast';
import { finishPrint, loadCompanyIdentity, openPrintWindow } from '@/lib/printDocument';
import { buildRfqHtml } from '@/features/procurement/printTemplates';

/**
 * Quotation amounts arrive as Decimal strings; format through Number so the
 * thousands separator actually appears.
 */
function money(value: number | string, currency = 'MYR') {
  return `${currency} ${Number(value || 0).toLocaleString('en-MY', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

const INVITATION_TONE: Record<string, string> = {
  sent: 'border-border text-muted-foreground',
  viewed: 'border-sky-500/50 text-sky-600 dark:text-sky-400',
  submitted: 'border-emerald-500/50 text-emerald-600 dark:text-emerald-400',
  awarded: 'border-amber-500/60 text-amber-700 dark:text-amber-400',
  not_selected: 'border-border text-muted-foreground',
  expired: 'border-destructive/50 text-destructive',
};

/** One compact status pill so ten rows read as a list, not ten boxes. */
function InvitationBadge({ status }: { status: string }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
        INVITATION_TONE[status] ?? INVITATION_TONE.sent
      }`}
    >
      {status === 'awarded' && <Award className="h-3 w-3" />}
      {status.replace('_', ' ')}
    </span>
  );
}

interface RfqItem {
  id: number;
  description: string;
  specification?: string;
  qty: number;
  uom?: string;
}

interface QuotationItem {
  id: number;
  rfqItemId?: number | null;
  description: string;
  qty: number;
  unitPrice: number;
  uom?: string;
  totalAmount: number;
}

interface Quotation {
  id: number;
  vendorId: number;
  quotedAmount: number;
  currency: string;
  validityDays?: number;
  deliveryDays?: number;
  paymentTerms?: string;
  remarks?: string;
  status: string;
  isAwarded: boolean;
  metadata?: any;
  vendor: { id: number; name: string; contactPerson?: string; email?: string };
  items: QuotationItem[];
}

interface RfqInvitation {
  id: number;
  vendorId: number;
  email: string;
  status: string;
  expiresAt: string;
  sentAt?: string | null;
  viewedAt?: string | null;
  submittedAt?: string | null;
  vendor: { id: number; name: string; contactPerson?: string | null; email?: string | null };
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
  requisition?: { id: number; division?: string; totalEstimatedCost?: number; referenceNumber?: string | null };
  items: RfqItem[];
  quotations: Quotation[];
  invitations?: RfqInvitation[];
}

export function RfqDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { can } = useAuth();
  const canManage = can('procurement.rfq.manage');

  // UoM comes from the master data, the same list the RFQ itself was created
  // with — a free-text box here produced "Pcs", "pcs" and "Piece" for the same
  // unit and made vendor quotes impossible to compare.
  const { data: uomData } = useReferenceData('uom');
  const uomOptions = toSelectOptions(uomData);


  const [isQuoteOpen, setIsQuoteOpen] = useState(false);
  const [quoteItems, setQuoteItems] = useState<{ description: string; qty: number; unitPrice: number; uom: string }[]>([
    { description: '', qty: 1, unitPrice: 0, uom: '' },
  ]);
  const [sendOpen, setSendOpen] = useState(false);
  const [selectedVendors, setSelectedVendors] = useState<number[]>([]);
  const [sentLinks, setSentLinks] = useState<
    { vendorName: string; email: string; link: string; delivered: boolean }[] | null
  >(null);
  /** Freshly minted per-vendor links, keyed by invitation id. */
  const [invitationLinks, setInvitationLinks] = useState<Record<number, string>>({});
  const [linkLoadingId, setLinkLoadingId] = useState<number | null>(null);
  const [unawardOpen, setUnawardOpen] = useState(false);
  const [quotationSort, setQuotationSort] = useState<'low' | 'high'>('low');
  const [expandedQuotations, setExpandedQuotations] = useState<Set<number>>(new Set());

  const { data: rfq, isLoading } = useQuery<Rfq>({
    queryKey: ['rfq', id],
    queryFn: () => apiClient.get(`/rfq/${id}`).then((r) => r.data.data),
  });

  const awardedQuotationId = rfq?.quotations.find((quote) => quote.isAwarded)?.id ?? null;
  useEffect(() => {
    if (awardedQuotationId == null) return;
    setExpandedQuotations((previous) => new Set(previous).add(awardedQuotationId));
  }, [awardedQuotationId]);

  const toggleQuotation = (quoteId: number) => {
    setExpandedQuotations((previous) => {
      const next = new Set(previous);
      if (next.has(quoteId)) next.delete(quoteId);
      else next.add(quoteId);
      return next;
    });
  };

  const sortedQuotations = [...(rfq?.quotations ?? [])].sort((a, b) =>
    quotationSort === 'low'
      ? Number(a.quotedAmount) - Number(b.quotedAmount)
      : Number(b.quotedAmount) - Number(a.quotedAmount)
  );
  const lowestQuote = Math.min(
    ...(rfq?.quotations ?? []).map((quote) => Number(quote.quotedAmount))
  );
  const submittedInvitations =
    rfq?.invitations?.filter((invitation) => invitation.submittedAt).length ?? 0;
  const invitationCount = rfq?.invitations?.length ?? 0;

  const { data: vendors = [] } = useQuery({
    queryKey: ['vendors', 'rfq-send'],
    queryFn: async () => {
      const res = await apiClient.get('/vendors', { params: { limit: 500 } });
      return (res.data.data ?? []) as { id: number; name: string; email?: string | null }[];
    },
    enabled: can('procurement.rfq.manage'),
  });

  const sendMutation = useMutation({
    mutationFn: () => apiClient.put(`/rfq/${id}/send`, { vendorIds: selectedVendors }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['rfq', id] });
      setSentLinks(res.data?.data?.invitations ?? []);
      setSendOpen(false);
      setSelectedVendors([]);
      toast.success(res.data?.message || 'RFQ sent');
    },
    onError: (err: any) =>
      toast.error(err.response?.data?.error || 'Could not send the RFQ'),
  });

  const quoteMutation = useMutation({
    mutationFn: (data: any) => apiClient.post(`/rfq/${id}/quotations`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['rfq', id] });
      setIsQuoteOpen(false);
      setQuoteItems([{ description: '', qty: 1, unitPrice: 0, uom: '' }]);
      toast.success('Quotation submitted');
    },
  });

  const awardMutation = useMutation({
    mutationFn: (quoteId: number) => apiClient.put(`/rfq/${id}/quotations/${quoteId}/award`),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['rfq', id] });
      const notified = res.data?.data?.notified;
      toast.success(
        typeof notified === 'number'
          ? `Quotation awarded — ${notified} vendor(s) notified by email`
          : 'Quotation awarded'
      );
    },
    onError: (err: any) =>
      toast.error(err.response?.data?.error || 'Could not award the quotation'),
  });

  const handlePrint = async () => {
    if (!rfq) return;
    const printWindow = openPrintWindow();
    if (!printWindow) return;
    const company = await loadCompanyIdentity();
    finishPrint(printWindow, `RFQ ${rfq.rfqNumber}`, buildRfqHtml(rfq, company));
  };

  const unawardMutation = useMutation({
    mutationFn: () => apiClient.post(`/rfq/${id}/unaward`),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['rfq', id] });
      setUnawardOpen(false);
      toast.success(res.data?.message || 'Award reversed');
    },
    onError: (err: any) =>
      toast.error(err.response?.data?.error || 'Could not reverse the award'),
  });

  /**
   * The portal stores only the token hash, so an existing link cannot be
   * shown. "Copy link" mints a fresh token for this vendor and copies it —
   * which invalidates the link that was emailed earlier.
   */
  const copyInvitationLink = async (invitation: RfqInvitation) => {
    setLinkLoadingId(invitation.id);
    try {
      const res = await apiClient.post(`/rfq/${id}/invitations/${invitation.id}/link`);
      const link = res.data?.data?.link as string | undefined;
      if (!link) throw new Error('No link returned');
      setInvitationLinks((previous) => ({ ...previous, [invitation.id]: link }));
      await navigator.clipboard.writeText(link);
      toast.success('Fresh link copied — the previously emailed link no longer works');
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Could not issue a quotation link');
    } finally {
      setLinkLoadingId(null);
    }
  };

  const addQuoteItem = () => setQuoteItems([...quoteItems, { description: '', qty: 1, unitPrice: 0, uom: '' }]);
  const updateQuoteItem = (idx: number, field: string, value: any) => {
    const updated = [...quoteItems];
    if (field === 'qty' || field === 'unitPrice') {
      (updated[idx] as any)[field] = parseFloat(value) || 0;
    } else {
      (updated[idx] as any)[field] = value;
    }
    setQuoteItems(updated);
  };
  const removeQuoteItem = (idx: number) => setQuoteItems(quoteItems.filter((_, i) => i !== idx));

  const handleQuoteSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    const items = quoteItems.filter((i) => i.description);
    quoteMutation.mutate({
      vendorId: parseInt(formData.get('vendorId') as string),
      quotedAmount: items.reduce((sum, i) => sum + i.qty * i.unitPrice, 0),
      currency: 'MYR',
      validityDays: formData.get('validityDays') ? parseInt(formData.get('validityDays') as string) : null,
      deliveryDays: formData.get('deliveryDays') ? parseInt(formData.get('deliveryDays') as string) : null,
      paymentTerms: formData.get('paymentTerms') || null,
      remarks: formData.get('remarks') || null,
      items,
    });
  };

  const itemColumns: DataTableColumn<RfqItem>[] = [
    { key: 'description', header: 'Description', accessor: (item) => item.description },
    { key: 'specification', header: 'Specification', accessor: (item) => item.specification || '-' },
    { key: 'qty', header: 'Qty', accessor: (item) => item.qty },
    { key: 'uom', header: 'UoM', accessor: (item) => item.uom || '-' },
  ];

  const quoteItemColumns = (q: Quotation): DataTableColumn<QuotationItem>[] => [
    { key: 'description', header: 'Description', accessor: (item) => item.description },
    { key: 'qty', header: 'Qty', accessor: (item) => item.qty },
    { key: 'unitPrice', header: 'Unit Price', accessor: (item) => money(item.unitPrice, q.currency) },
    { key: 'uom', header: 'UoM', accessor: (item) => item.uom || '-' },
    { key: 'total', header: 'Total', align: 'right', accessor: (item) => money(item.totalAmount, q.currency) },
  ];

  if (isLoading) return <div className="text-center py-8">Loading...</div>;
  if (!rfq) return <div className="text-center py-8">RFQ not found</div>;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="sm" onClick={() => navigate('/rfq')}>
            <ArrowLeft className="h-4 w-4 mr-1" /> Back
          </Button>
          <div>
            <h1 className="text-2xl font-bold">{rfq.rfqNumber}</h1>
            <p className="text-muted-foreground">{rfq.title}</p>
          </div>
        </div>
        <div className="flex gap-2">
          {canManage && ['draft', 'sent', 'receiving'].includes(rfq.status) && (
            <Button
              onClick={() => {
                setSelectedVendors(rfq.invitations?.map((invitation) => invitation.vendorId) ?? []);
                setSendOpen(true);
              }}
            >
              <Send className="mr-2 h-4 w-4" />
              {rfq.status === 'draft' ? 'Send RFQ' : 'Manage / resend'}
            </Button>
          )}
          <Button variant="outline" onClick={handlePrint}>
            <Printer className="mr-2 h-4 w-4" /> Print
          </Button>
          {rfq.status === 'awarded' && can('procurement.po.manage') && (
            <Button
              onClick={() => navigate(`/procurement/purchase-orders/new?rfqId=${rfq.id}`)}
            >
              <ShoppingCart className="mr-2 h-4 w-4" />
              Create Purchase Order
            </Button>
          )}
          {rfq.status === 'awarded' && canManage && (
            <Button variant="outline" onClick={() => setUnawardOpen(true)}>
              Undo award
            </Button>
          )}
          {rfq.status !== 'draft' && (
            <>
              {canManage && (
                <Button onClick={() => setIsQuoteOpen(true)}>
                  <Plus className="mr-2 h-4 w-4" /> Add Quotation
                </Button>
              )}

              <FormDialog
                open={isQuoteOpen}
                onOpenChange={setIsQuoteOpen}
                title="Submit Vendor Quotation"
                description="Enter quotation details and pricing for this RFQ"
                maxWidth="xl"
                onSubmit={handleQuoteSubmit}
                submitLabel="Submit Quotation"
                isSubmitting={quoteMutation.isPending}
              >
                <div className="grid grid-cols-3 gap-4">
                  <div><Label>Vendor ID *</Label><Input name="vendorId" type="number" required /></div>
                  <div><Label>Validity (days)</Label><Input name="validityDays" type="number" /></div>
                  <div><Label>Delivery (days)</Label><Input name="deliveryDays" type="number" /></div>
                  <div className="col-span-3"><Label>Payment Terms</Label><Input name="paymentTerms" /></div>
                  <div className="col-span-3"><Label>Remarks</Label><Textarea name="remarks" /></div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-2">
                    <Label>Quotation Items</Label>
                    <Button type="button" variant="outline" size="sm" onClick={addQuoteItem}>+ Add</Button>
                  </div>
                  {quoteItems.map((item, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2 items-end mb-2">
                      <div className="col-span-4">
                        <Input placeholder="Description" value={item.description} onChange={(e) => updateQuoteItem(idx, 'description', e.target.value)} required />
                      </div>
                      <div className="col-span-2">
                        <Input type="number" placeholder="Qty" value={item.qty} onChange={(e) => updateQuoteItem(idx, 'qty', e.target.value)} min={1} />
                      </div>
                      <div className="col-span-2">
                        <Input type="number" placeholder="Unit Price" value={item.unitPrice || ''} onChange={(e) => updateQuoteItem(idx, 'unitPrice', e.target.value)} min={0} step={0.01} />
                      </div>
                      <div className="col-span-2">
                        <Select
                          value={item.uom}
                          onValueChange={(value) => updateQuoteItem(idx, 'uom', value)}
                        >
                          <SelectTrigger className="h-9">
                            <SelectValue placeholder="UoM" />
                          </SelectTrigger>
                          <SelectContent>
                            {uomOptions.map((opt) => (
                              <SelectItem key={opt.value} value={opt.value}>
                                {opt.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="col-span-1">
                        <span className="text-xs font-medium block truncate">= {(item.qty * item.unitPrice).toFixed(2)}</span>
                      </div>
                      <div className="col-span-1">
                        {quoteItems.length > 1 && (
                          <Button type="button" variant="ghost" size="sm" onClick={() => removeQuoteItem(idx)} className="h-8 w-8 p-0 text-red-600">
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </FormDialog>
            </>
          )}
        </div>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-sm">Overview</CardTitle></CardHeader>
        <CardContent>
          <DetailList>
            <InfoRow label="Status" value={<StatusBadge domain="rfq" value={rfq.status} />} />
            <InfoRow label="Type" value={<Badge variant="outline">{rfq.type}</Badge>} />
            <InfoRow
              label="Closing Date"
              value={rfq.closingDate ? new Date(rfq.closingDate).toLocaleDateString() : '-'}
            />
            {rfq.requisition && (
              <InfoRow
                label="Source requisition"
                value={
                  <Link
                    to="/procurement/requisitions"
                    className="text-primary hover:underline"
                  >
                    {rfq.requisition.referenceNumber ?? `#${rfq.requisition.id}`}
                  </Link>
                }
              />
            )}
          </DetailList>
        </CardContent>
      </Card>

      {rfq.description && (
        <Card>
          <CardHeader><CardTitle className="text-sm">Description</CardTitle></CardHeader>
          <CardContent><p>{rfq.description}</p></CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle>RFQ Items</CardTitle></CardHeader>
        <CardContent>
          <DataTable columns={itemColumns} data={rfq.items} rowKey={(item) => item.id} emptyTitle="No items" />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>Vendors invited ({invitationCount})</CardTitle>
          {invitationCount > 0 && (
            <div className="flex items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 px-2.5 py-0.5 text-emerald-600 dark:text-emerald-400">
                {submittedInvitations} submitted
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-muted-foreground">
                {invitationCount - submittedInvitations} awaiting
              </span>
            </div>
          )}
        </CardHeader>
        <CardContent>
          {!rfq.invitations || rfq.invitations.length === 0 ? (
            <p className="py-4 text-center text-muted-foreground">
              No vendors invited yet. Use “Send RFQ” to choose registered vendors.
            </p>
          ) : (
            <>
              <div className="overflow-hidden rounded-md border dark:border-gray-800">
                <div className="divide-y divide-border dark:divide-gray-800">
                  {rfq.invitations.map((invitation) => {
                    const expired = new Date(invitation.expiresAt).getTime() <= Date.now();
                    const canCopyLink =
                      !expired && !['awarded', 'cancelled'].includes(rfq.status);

                    return (
                      <div key={invitation.id} className="px-4 py-2.5 hover:bg-muted/30">
                        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium">
                              {invitation.vendor.name}
                            </p>
                            <p className="truncate text-xs text-muted-foreground">
                              {invitation.email} · expires{' '}
                              {new Date(invitation.expiresAt).toLocaleDateString()}
                              {expired && ' · expired'}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-3">
                            <InvitationBadge status={invitation.status} />
                            {invitation.submittedAt && (
                              <span className="text-[11px] text-muted-foreground">
                                {new Date(invitation.submittedAt).toLocaleDateString()}
                              </span>
                            )}
                            {canManage &&
                              (canCopyLink ? (
                                <button
                                  type="button"
                                  className="inline-flex items-center gap-1 text-xs text-primary hover:underline disabled:opacity-50"
                                  title="Issues a fresh secure link; the previously emailed link stops working"
                                  disabled={linkLoadingId === invitation.id}
                                  onClick={() => copyInvitationLink(invitation)}
                                >
                                  {linkLoadingId === invitation.id ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <Link2 className="h-3.5 w-3.5" />
                                  )}
                                  Copy link
                                </button>
                              ) : (
                                <span
                                  className="text-[11px] text-muted-foreground"
                                  title={
                                    expired
                                      ? 'The invitation expired. Send the RFQ again to reissue links.'
                                      : 'The RFQ is closed, so vendor links are no longer usable.'
                                  }
                                >
                                  {expired ? 'Link expired' : 'RFQ closed'}
                                </span>
                              ))}
                          </div>
                        </div>
                        {invitationLinks[invitation.id] && (
                          <p className="mt-1 break-all font-mono text-[11px] text-muted-foreground">
                            {invitationLinks[invitation.id]}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
              <p className="mt-2 text-[11px] text-muted-foreground">
                Only a hash of each link is stored. “Copy link” issues a fresh link for
                that vendor and invalidates the one emailed earlier.
              </p>
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>Quotations ({rfq.quotations.length})</CardTitle>
          {rfq.quotations.length > 1 && (
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">Sort by</span>
              <Select
                value={quotationSort}
                onValueChange={(value) => setQuotationSort(value as 'low' | 'high')}
              >
                <SelectTrigger className="h-8 w-[190px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="low">Lowest cost first</SelectItem>
                  <SelectItem value="high">Highest cost first</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
        </CardHeader>
        <CardContent>
          {rfq.quotations.length === 0 ? (
            <p className="text-muted-foreground text-center py-4">No quotations received yet</p>
          ) : (
            <div className="space-y-3">
              {sortedQuotations.map((q: Quotation, index) => {
                const expanded = expandedQuotations.has(q.id);
                const isLowest =
                  rfq.quotations.length > 1 && Number(q.quotedAmount) === lowestQuote;
                const terms = [
                  q.deliveryDays ? `Delivery ${q.deliveryDays} days` : null,
                  q.validityDays ? `Valid ${q.validityDays} days` : null,
                  q.paymentTerms ? `Terms: ${q.paymentTerms}` : null,
                  q.remarks ?? null,
                ].filter((value): value is string => Boolean(value));

                return (
                  <div
                    key={q.id}
                    className={`overflow-hidden rounded-lg border dark:border-gray-800 ${
                      q.isAwarded ? 'border-amber-500/50' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-4 px-4 py-3">
                      <button
                        type="button"
                        onClick={() => toggleQuotation(q.id)}
                        aria-expanded={expanded}
                        className="flex min-w-0 flex-1 items-start gap-3 text-left"
                      >
                        <ChevronDown
                          className={`mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform ${
                            expanded ? 'rotate-180' : ''
                          }`}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-medium text-muted-foreground">
                              #{index + 1}
                            </span>
                            <span className="truncate font-semibold">{q.vendor.name}</span>
                            {q.isAwarded ? (
                              <span
                                title="Selected quotation"
                                className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-amber-500/60 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400"
                              >
                                <Award className="h-3 w-3" />
                                Awarded
                              </span>
                            ) : (
                              <span className="inline-flex shrink-0 items-center rounded-md border border-sky-500/40 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-sky-600 dark:text-sky-400">
                                {q.status}
                              </span>
                            )}
                            {isLowest && !q.isAwarded && (
                              <span className="inline-flex shrink-0 items-center rounded-full border border-emerald-500/50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-600 dark:text-emerald-400">
                                Lowest price
                              </span>
                            )}
                          </span>
                          {terms.length > 0 && (
                            <span className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                              {terms.map((term) => (
                                <span key={term} className="max-w-[22rem] truncate">
                                  {term}
                                </span>
                              ))}
                            </span>
                          )}
                        </span>
                      </button>

                      <div className="flex shrink-0 items-center gap-3">
                        <div className="text-right">
                          <p className="text-base font-bold leading-tight tabular-nums">
                            {money(q.quotedAmount, q.currency)}
                          </p>
                          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                            Quoted
                          </p>
                        </div>
                        {rfq.status !== 'draft' &&
                          rfq.status !== 'awarded' &&
                          !q.isAwarded &&
                          can('procurement.rfq.manage') && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => awardMutation.mutate(q.id)}
                            >
                              <Award className="h-4 w-4 mr-1.5" />
                              Award
                            </Button>
                          )}
                      </div>
                    </div>

                    {expanded && (
                      <div className="border-t px-4 pb-4 pt-3 dark:border-gray-800">
                        {q.items.length > 0 ? (
                          <DataTable
                            columns={quoteItemColumns(q)}
                            data={q.items}
                            rowKey={(item) => item.id}
                            emptyTitle="No items"
                          />
                        ) : (
                          <p className="text-sm text-muted-foreground">
                            No line items were entered for this quotation.
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <FormDialog
        open={sendOpen}
        onOpenChange={setSendOpen}
        title="Send RFQ to vendors"
        description="Choose at least two registered vendors. Each gets a unique secure link."
        maxWidth="lg"
        onSubmit={() => sendMutation.mutate()}
        submitLabel="Send to selected vendors"
        isSubmitting={sendMutation.isPending}
        submitDisabled={selectedVendors.length < 2}
      >
        <div className="max-h-80 space-y-2 overflow-y-auto">
          {vendors.map((vendor) => (
            <label
              key={vendor.id}
              className={`flex items-start gap-3 rounded-md border dark:border-gray-800 px-3 py-2 text-sm ${
                vendor.email ? '' : 'opacity-60'
              }`}
            >
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-primary"
                checked={selectedVendors.includes(vendor.id)}
                onChange={(event) =>
                  setSelectedVendors((prev) =>
                    event.target.checked
                      ? [...prev, vendor.id]
                      : prev.filter((vendorId) => vendorId !== vendor.id)
                  )
                }
              />
              <span>
                <span className="font-medium">{vendor.name}</span>
                <span className="block text-xs text-muted-foreground">
                  {vendor.email || 'No email — the link cannot be emailed'}
                </span>
              </span>
            </label>
          ))}
          {vendors.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No registered vendors found. Add them under Vendors first.
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              {selectedVendors.length < 2
                ? `Select at least two vendors — ${selectedVendors.length} selected.`
                : `${selectedVendors.length} vendors selected.`}
            </p>
          )}
        </div>
      </FormDialog>

      <FormDialog
        open={sentLinks !== null}
        onOpenChange={(open) => {
          if (!open) setSentLinks(null);
        }}
        title="Vendor quotation links"
        description="Each vendor was emailed a unique link. Copy a link manually if email is not configured."
        maxWidth="lg"
        onSubmit={() => setSentLinks(null)}
        submitLabel="Done"
      >
        <div className="max-h-80 space-y-2 overflow-y-auto">
          {sentLinks?.map((link) => (
            <div
              key={link.email}
              className="rounded-md border px-3 py-2 text-sm dark:border-gray-800"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="font-medium">{link.vendorName}</p>
                  <p className="text-xs text-muted-foreground">
                    {link.email}
                    {link.delivered ? '' : ' · email not delivered'}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    navigator.clipboard.writeText(link.link);
                    toast.success('Link copied');
                  }}
                >
                  <Copy className="mr-1.5 h-3.5 w-3.5" />
                  Copy
                </Button>
              </div>
              <p className="mt-1 break-all text-[11px] text-muted-foreground">{link.link}</p>
            </div>
          ))}
        </div>
      </FormDialog>

      <ConfirmDialog
        open={unawardOpen}
        onOpenChange={setUnawardOpen}
        title="Reverse this award?"
        description="Vendors were already emailed when this RFQ was awarded. Reversing the award does not send a retraction email — the RFQ returns to receiving and you can award again."
        confirmLabel="Reverse award"
        onConfirm={() => unawardMutation.mutate()}
        isConfirming={unawardMutation.isPending}
      />
    </div>
  );
}
