import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  AlertCircle,
  Ban,
  Building2,
  ChevronRight,
  Loader2,
  Plus,
  Search,
  ShoppingCart,
  Trash2,
  X,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { StatusBadge } from '@/components/ui/status-badge';
import { DatePicker } from '@/components/ui/date-picker';
import { Badge } from '@/components/ui/badge';
import { RichListBox } from '@/components/ui/rich-listbox';
import { PageHeader } from '@/components/layout/PageHeader';
import apiClient from '@/api/client';
import { formatMYR } from '@/lib/format';
import { cn, requisitionRef } from '@/lib/utils';
import type { RequisitionForm } from '@/types';
import {
  SourcePickerDialog,
  type SourceSelection,
} from '@/features/procurement/SourcePickerDialog';

/**
 * PO creation — from an awarded RFQ, an approved requisition, or blank.
 *
 * The RFQ path is preferred: it fixes the vendor to the winning quotation and
 * copies that quotation's priced lines, so the order agrees with the quote the
 * vendor is bound to. The requisition path copies the RF's items and inherits
 * its project/budget; the vendor stays a manual pick. The totals shown are
 * informational — the server recomputes from the lines on save.
 */

interface PoItemRow {
  description: string;
  remark: string;
  qty: number | '';
  unitPrice: number | '';
  uom: string;
}

const emptyRow: PoItemRow = { description: '', remark: '', qty: 1, unitPrice: 0, uom: 'Unit' };

/** The winning quotation, as returned by GET /rfq/:id. */
interface AwardedRfq {
  id: number;
  rfqNumber: string;
  title: string;
  status: string;
  requisitionId?: number | null;
  requisition?: RequisitionForm | null;
  items?: { id: number; description: string; specification?: string | null }[];
  quotations: {
    id: number;
    vendorId: number;
    quotedAmount: number | string;
    paymentTerms?: string | null;
    deliveryDays?: number | null;
    isAwarded: boolean;
    vendor?: { id: number; name: string };
    items: {
      id: number;
      rfqItemId?: number | null;
      description: string;
      qty: number;
      unitPrice: number | string;
      uom?: string | null;
    }[];
  }[];
}

interface SourcedRfq {
  id: number;
  rfqNumber: string;
  title: string;
  quotationId: number;
  vendorName: string;
  total: number;
}

/** Row shape from GET /rfq is now handled by the shared SourcePickerDialog. */

type SourceMode = 'rfq' | 'requisition' | 'blank';

export function PurchaseOrderFormPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const deepLinkRfId = searchParams.get('requisitionId');
  const deepLinkRfqId = searchParams.get('rfqId');

  const [sourceMode, setSourceMode] = useState<SourceMode>('rfq');
  const [sourcedRf, setSourcedRf] = useState<RequisitionForm | null>(null);
  const [sourcedRfq, setSourcedRfq] = useState<SourcedRfq | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [vendorId, setVendorId] = useState('');
  const [poType, setPoType] = useState<'po' | 'lo'>('po');
  const [taxAmount, setTaxAmount] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [expectedDeliveryDate, setExpectedDeliveryDate] = useState('');
  const [paymentTerms, setPaymentTerms] = useState('');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<PoItemRow[]>([{ ...emptyRow }]);
  const [formError, setFormError] = useState('');

  // Deep-link: load the RF straight into sourced mode.
  const { data: deepLinkData, isError: deepLinkFailed } = useQuery({
    queryKey: ['requisition', deepLinkRfId],
    queryFn: async () => {
      const res = await apiClient.get(`/requisitions/${deepLinkRfId}`);
      return res.data.data as RequisitionForm;
    },
    enabled: !!deepLinkRfId,
  });

  // Deep-link from an awarded RFQ (the RFQ detail page's "Create PO").
  const { data: deepLinkRfq, isError: deepLinkRfqFailed } = useQuery({
    queryKey: ['rfq', deepLinkRfqId],
    queryFn: async () => {
      const res = await apiClient.get(`/rfq/${deepLinkRfqId}`);
      return res.data.data as AwardedRfq;
    },
    enabled: !!deepLinkRfqId,
  });

  useEffect(() => {
    if (deepLinkData) applySource(deepLinkData);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deepLinkData]);

  useEffect(() => {
    if (deepLinkRfq) applyRfqSource(deepLinkRfq);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deepLinkRfq]);

  const { data: vendors = [] } = useQuery({
    queryKey: ['vendors', 'for-po'],
    queryFn: async () => {
      const res = await apiClient.get('/vendors', { params: { limit: 500 } });
      return (res.data?.data ?? []) as {
        id: number;
        name: string;
        email?: string | null;
        category?: string | null;
      }[];
    },
  });

  function applySource(rf: RequisitionForm) {
    setSourceMode('requisition');
    setSourcedRfq(null);
    setSourcedRf(rf);
    setItems(
      rf.items?.length
        ? rf.items.map((item) => ({
            description: item.description,
            remark: item.remark ?? '',
            qty: Number(item.qty) || 1,
            unitPrice: Number(item.unitPrice) || 0,
            uom: item.uom || 'Unit',
          }))
        : [{ ...emptyRow }]
    );
    setFormError('');
  }

  function applyRfqSource(rfq: AwardedRfq) {
    const awarded = rfq.quotations?.find((quote) => quote.isAwarded);
    if (!awarded) {
      setFormError('This RFQ has no awarded quotation, so it cannot source a purchase order.');
      return;
    }

    const vendorName = awarded.vendor?.name ?? `Vendor #${awarded.vendorId}`;
    setSourceMode('rfq');
    setSourcedRfq({
      id: rfq.id,
      rfqNumber: rfq.rfqNumber,
      title: rfq.title,
      quotationId: awarded.id,
      vendorName,
      total: Number(awarded.quotedAmount) || 0,
    });
    setSourcedRf((rfq.requisition as RequisitionForm) ?? null);
    setVendorId(String(awarded.vendorId));
    const specificationByRfqItem = new Map(
      (rfq.items ?? []).map((item) => [item.id, item.specification ?? ''])
    );
    setItems(
      awarded.items?.length
        ? awarded.items.map((item) => ({
            description: item.description,
            remark:
              (item.rfqItemId != null
                ? specificationByRfqItem.get(item.rfqItemId)
                : '') ?? '',
            qty: Number(item.qty) || 1,
            unitPrice: Number(item.unitPrice) || 0,
            uom: item.uom || 'Unit',
          }))
        : [{ ...emptyRow }]
    );
    if (awarded.paymentTerms) setPaymentTerms(awarded.paymentTerms);
    if (awarded.deliveryDays) {
      const date = new Date();
      date.setDate(date.getDate() + awarded.deliveryDays);
      setExpectedDeliveryDate(date.toISOString().slice(0, 10));
    }
    setNotes(`Sourced from ${rfq.rfqNumber} — awarded quotation from ${vendorName}.`);
    setFormError('');
  }

  const selectRfq = async (rfqId: number) => {
    setSourceLoading(true);
    setFormError('');
    try {
      const res = await apiClient.get(`/rfq/${rfqId}`);
      applyRfqSource(res.data.data as AwardedRfq);
    } catch (err: any) {
      setFormError(err.response?.data?.error || 'Could not load the awarded RFQ source.');
    } finally {
      setSourceLoading(false);
    }
  };

  const changeMode = (mode: SourceMode) => {
    setSourceMode(mode);
    setSourcedRf(null);
    setSourcedRfq(null);
    setItems([{ ...emptyRow }]);
    setVendorId('');
    setFormError('');
    if (deepLinkRfId) searchParams.delete('requisitionId');
    if (deepLinkRfqId) searchParams.delete('rfqId');
    if (deepLinkRfId || deepLinkRfqId) setSearchParams(searchParams, { replace: true });
  };

  const clearSource = () => {
    const cameFromRfq = Boolean(sourcedRfq);
    setSourcedRf(null);
    setSourcedRfq(null);
    setItems([{ ...emptyRow }]);
    if (cameFromRfq) setVendorId('');
    if (deepLinkRfId) searchParams.delete('requisitionId');
    if (deepLinkRfqId) searchParams.delete('rfqId');
    if (deepLinkRfId || deepLinkRfqId) setSearchParams(searchParams, { replace: true });
  };

  const handlePicked = (selection: SourceSelection) => {
    if (selection.kind === 'rfq') {
      // The list row is light; load the RFQ so vendor, lines and terms come
      // from the actual winning quotation.
      void selectRfq(selection.rfq.id);
      return;
    }
    applySource(selection.requisition as unknown as RequisitionForm);
  };

  const subtotal = items.reduce(
    (sum, item) => sum + (Number(item.qty) || 0) * (Number(item.unitPrice) || 0),
    0
  );
  const tax = Number(taxAmount || 0);
  const grandTotal = subtotal + tax;

  const createMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        type: poType,
        vendorId: Number(vendorId),
        requisitionId: sourcedRf?.id ?? null,
        // Links the PO to the winning quote; the API re-checks the award.
        quotationId: sourcedRfq?.quotationId ?? null,
        projectId: sourcedRf?.projectId ?? null,
        budgetItemId: sourcedRf?.budgetItemId ?? null,
        taxAmount: tax,
        totalAmount: subtotal,
        grandTotal,
        currency: 'MYR',
        deliveryAddress: deliveryAddress.trim() || null,
        expectedDeliveryDate: expectedDeliveryDate
          ? new Date(expectedDeliveryDate + 'T00:00:00').toISOString()
          : null,
        paymentTerms: paymentTerms.trim() || null,
        notes: notes.trim() || null,
        items: items
          .filter((row) => row.description.trim())
          .map((row) => ({
            description: row.description.trim(),
            remark: row.remark.trim() || null,
            qty: Number(row.qty) || 1,
            unitPrice: Number(row.unitPrice) || 0,
            uom: row.uom || null,
          })),
      };
      const res = await apiClient.post('/purchase-orders', payload);
      return res.data.data;
    },
    onSuccess: (po) => {
      navigate(`/procurement/purchase-orders/${po.id}`);
    },
    onError: (err: any) => {
      setFormError(err.response?.data?.error || 'Failed to create purchase order');
    },
  });

  const handleSubmit = () => {
    setFormError('');
    if (!vendorId) {
      setFormError('Pick a vendor for this order');
      return;
    }
    if (!items.some((row) => row.description.trim())) {
      setFormError('At least one item with a description is required');
      return;
    }
    createMutation.mutate();
  };

  const updateRow = (index: number, field: keyof PoItemRow, value: any) => {
    setItems((prev) => prev.map((row, i) => (i === index ? { ...row, [field]: value } : row)));
  };

  return (
    <div className="animate-fade-in space-y-6">
      <PageHeader
        title="New Purchase Order"
        description="Sourced from an awarded RFQ, an approved requisition, or a blank order"
        icon={ShoppingCart}
      />

      {formError && (
        <div className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          <AlertCircle className="h-4 w-4" />
          {formError}
        </div>
      )}

      {/* Source */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Source</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="inline-flex rounded-md border border-border/60 p-0.5">
            {(['rfq', 'requisition', 'blank'] as SourceMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => changeMode(mode)}
                className={cn(
                  'rounded px-3 py-1.5 text-sm transition-colors',
                  sourceMode === mode
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-muted'
                )}
              >
                {mode === 'rfq' ? 'Awarded RFQ' : mode === 'requisition' ? 'Requisition' : 'Blank'}
              </button>
            ))}
          </div>

          {sourceMode === 'rfq' ? (
            sourcedRfq ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2.5 dark:border-gray-700">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-medium">{sourcedRfq.rfqNumber}</span>
                  <Badge variant="outline">awarded</Badge>
                  <span className="truncate text-sm text-muted-foreground">{sourcedRfq.title}</span>
                  <span className="text-sm text-muted-foreground">· {sourcedRfq.vendorName}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-sm font-medium tabular-nums">
                    {formatMYR(sourcedRfq.total)}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    onClick={clearSource}
                    aria-label="Unlink RFQ"
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            ) : deepLinkRfqFailed && deepLinkRfqId ? (
              <p className="text-sm text-muted-foreground">
                RFQ #{deepLinkRfqId} could not be loaded — raise this PO from a requisition
                or blank instead.
              </p>
            ) : sourceLoading ? (
              <div className="flex items-center gap-2 rounded-md border border-dashed px-3 py-3 text-sm text-muted-foreground dark:border-gray-700">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading the awarded quotation…
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setPickerOpen(true)}
                className="flex w-full items-center justify-between rounded-md border border-dashed px-3 py-3 text-sm transition-colors hover:bg-muted/40 dark:border-gray-700"
              >
                <span className="flex items-center gap-2 text-muted-foreground">
                  <Search className="h-4 w-4" />
                  Browse awarded RFQs
                  <span className="hidden text-xs sm:inline">
                    — locks the vendor to the winning quotation and copies its prices
                  </span>
                </span>
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              </button>
            )
          ) : sourceMode === 'requisition' ? (
            sourcedRf ? (
              <div className="flex items-center justify-between rounded-md border dark:border-gray-700 px-3 py-2.5">
                <div className="flex items-center gap-3">
                  <span className="font-mono text-sm font-medium">
                    {requisitionRef(sourcedRf)}
                  </span>
                  <StatusBadge domain="requisition" value={sourcedRf.status} />
                  <span className="truncate text-sm text-muted-foreground">
                    {sourcedRf.purpose || 'No purpose recorded'}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-sm font-medium tabular-nums">
                    {formatMYR(sourcedRf.totalEstimatedCost)}
                  </span>
                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={clearSource} aria-label="Unlink requisition">
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            ) : deepLinkFailed && deepLinkRfId ? (
              <p className="text-sm text-muted-foreground">
                Requisition #{deepLinkRfId} could not be loaded — raise this PO without a source.
              </p>
            ) : (
              <button
                type="button"
                onClick={() => setPickerOpen(true)}
                className="flex w-full items-center justify-between rounded-md border border-dashed px-3 py-3 text-sm transition-colors hover:bg-muted/40 dark:border-gray-700"
              >
                <span className="flex items-center gap-2 text-muted-foreground">
                  <Search className="h-4 w-4" />
                  Browse approved requisitions
                  <span className="hidden text-xs sm:inline">
                    — copies its items; adjust them before creating the order
                  </span>
                </span>
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              </button>
            )
          ) : (
            <p className="text-sm text-muted-foreground">
              Standalone order — pick a vendor below and enter the items manually.
            </p>
          )}
        </CardContent>
      </Card>

      {/* Order details */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Order Details</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-2">
              <Label>Vendor *</Label>
              <RichListBox
                value={vendorId || 'none'}
                onChange={(value) => setVendorId(value === 'none' ? '' : value)}
                disabled={Boolean(sourcedRfq)}
                placeholder="Pick a vendor"
                searchPlaceholder="Search vendors by name, email or category…"
                emptyMessage="No vendors found."
                items={[
                  { value: 'none', label: 'No vendor selected', icon: Ban },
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
              {sourcedRfq && (
                <p className="text-xs text-muted-foreground">
                  Fixed by the awarded quotation ({sourcedRfq.vendorName}).
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label>Type</Label>
              <Select value={poType} onValueChange={(v) => setPoType(v as 'po' | 'lo')}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="po">Purchase Order</SelectItem>
                  <SelectItem value="lo">Local Order</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Currency</Label>
              <Input value="MYR" disabled />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-2">
              <Label>Expected Delivery</Label>
              <DatePicker
                value={expectedDeliveryDate}
                onChange={setExpectedDeliveryDate}
              />
            </div>
            <div className="space-y-2">
              <Label>Payment Terms</Label>
              <Input value={paymentTerms} onChange={(e) => setPaymentTerms(e.target.value)} placeholder="e.g., Net 30" />
            </div>
            <div className="space-y-2">
              <Label>Delivery Address</Label>
              <Input value={deliveryAddress} onChange={(e) => setDeliveryAddress(e.target.value)} />
            </div>
          </div>
          <div className="space-y-2">
            <Label>Notes</Label>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="Optional" />
          </div>
          {sourcedRf?.projectId && (
            <p className="text-xs text-muted-foreground">
              Project and budget are inherited from the source requisition.
            </p>
          )}
        </CardContent>
      </Card>

      {/* Items */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-2">
          <CardTitle className="text-base">Items</CardTitle>
          <Button size="sm" variant="outline" onClick={() => setItems((prev) => [...prev, { ...emptyRow }])}>
            <Plus className="mr-1.5 h-4 w-4" />
            Add Item
          </Button>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Description</TableHead>
                <TableHead className="w-52">Remark</TableHead>
                <TableHead className="w-20">Qty</TableHead>
                <TableHead className="w-24">UoM</TableHead>
                <TableHead className="w-32 text-right">Unit Price</TableHead>
                <TableHead className="w-32 text-right">Line Total</TableHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((row, index) => (
                <TableRow key={index}>
                  <TableCell>
                    <Input
                      value={row.description}
                      onChange={(e) => updateRow(index, 'description', e.target.value)}
                      placeholder="What is being ordered"
                      className="h-8"
                    />
                  </TableCell>
                  <TableCell>
                    <Input
                      value={row.remark}
                      onChange={(e) => updateRow(index, 'remark', e.target.value)}
                      placeholder="Specification / note"
                      className="h-8"
                    />
                  </TableCell>
                  <TableCell>
                    <Input
                      type="number"
                      min={1}
                      value={row.qty}
                      onChange={(e) => updateRow(index, 'qty', e.target.value === '' ? '' : parseInt(e.target.value) || 0)}
                      className="h-8 text-right [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    />
                  </TableCell>
                  <TableCell>
                    <Input value={row.uom} onChange={(e) => updateRow(index, 'uom', e.target.value)} className="h-8" />
                  </TableCell>
                  <TableCell>
                    <Input
                      type="number"
                      min={0}
                      step="0.01"
                      value={row.unitPrice}
                      onChange={(e) => updateRow(index, 'unitPrice', e.target.value === '' ? '' : parseFloat(e.target.value) || 0)}
                      className="h-8 text-right [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatMYR((Number(row.qty) || 0) * (Number(row.unitPrice) || 0))}
                  </TableCell>
                  <TableCell>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      disabled={items.length <= 1}
                      onClick={() => setItems((prev) => prev.filter((_, i) => i !== index))}
                      aria-label="Remove item"
                    >
                      <Trash2 className="h-3.5 w-3.5 text-destructive" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="mt-4 flex flex-col items-end gap-1 text-sm">
            <div className="flex gap-8">
              <span className="text-muted-foreground">Subtotal</span>
              <span className="w-36 text-right font-medium tabular-nums">{formatMYR(subtotal)}</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-muted-foreground">Tax</span>
              <Input
                type="number"
                min={0}
                step="0.01"
                value={taxAmount}
                onChange={(e) => setTaxAmount(e.target.value)}
                className="h-8 w-36 text-right"
                placeholder="0.00"
              />
            </div>
            <div className="flex gap-8 border-t pt-1 font-semibold">
              <span>Grand Total</span>
              <span className="w-36 text-right tabular-nums">{formatMYR(grandTotal)}</span>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={() => navigate(-1)}>
          Cancel
        </Button>
        <Button onClick={handleSubmit} disabled={createMutation.isPending}>
          <ShoppingCart className="mr-2 h-4 w-4" />
          Create Purchase Order
        </Button>
      </div>

      <SourcePickerDialog
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        mode={sourceMode === 'rfq' ? 'awarded-rfq' : 'po-requisition'}
        onSelect={handlePicked}
      />
    </div>
  );
}
