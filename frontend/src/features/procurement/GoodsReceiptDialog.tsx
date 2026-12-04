import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/api/client';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { FormDialog } from '@/components/ui/form-dialog';
import { RichListBox } from '@/components/ui/rich-listbox';
import { StatusBadge } from '@/components/ui/status-badge';
import { DatePicker } from '@/components/ui/date-picker';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Ban, PackageCheck, PackageOpen, User } from 'lucide-react';
import toast from '@/lib/toast';
import { useAuth } from '@/hooks/useAuth';

/**
 * Receive goods against a purchase order.
 *
 * The same dialog serves two entry points: the PO detail page (order fixed)
 * and the Goods Receipts page (pick an approved order first). Lines default to
 * the outstanding quantity, so the common "everything arrived" case is one
 * click; partial deliveries and rejections are editable per line.
 */

interface PoForReceipt {
  id: number;
  poNumber: string;
  status: string;
  vendor?: { name: string } | null;
  items: {
    id: number;
    description: string;
    qty: number;
    receivedQty: number;
    uom?: string | null;
  }[];
}

interface PoOption {
  id: number;
  poNumber: string;
  status: string;
  grandTotal: number | string;
  vendor?: { name: string } | null;
}

interface ReceiptRow {
  poItemId: number;
  description: string;
  orderedQty: number;
  alreadyReceived: number;
  uom: string;
  receivedQty: number | '';
  acceptedQty: number | '';
  rejectedQty: number | '';
  rejectionReason: string;
}

interface GoodsReceiptDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Fix the order (PO detail). Omit to show the order picker. */
  purchaseOrderId?: number | null;
}

const NONE = 'none';
const RECEIVABLE_STATUSES = ['approved', 'partially_received'];

export function GoodsReceiptDialog({
  open,
  onOpenChange,
  purchaseOrderId,
}: GoodsReceiptDialogProps) {
  const queryClient = useQueryClient();
  const { can } = useAuth();
  const canRegisterAssets = can('asset.manage');
  const [createAssets, setCreateAssets] = useState(false);
  const [selectedPoId, setSelectedPoId] = useState(NONE);
  const [receivedDate, setReceivedDate] = useState(
    new Date().toISOString().slice(0, 10)
  );
  const [inspectedById, setInspectedById] = useState(NONE);
  const [inspectedBy, setInspectedBy] = useState('');
  const [notes, setNotes] = useState('');
  const [rows, setRows] = useState<ReceiptRow[]>([]);
  const [formError, setFormError] = useState('');

  const activePoId = purchaseOrderId ?? (selectedPoId === NONE ? null : Number(selectedPoId));

  const { data: po } = useQuery({
    queryKey: ['purchaseOrder', activePoId],
    queryFn: () =>
      apiClient.get(`/purchase-orders/${activePoId}`).then((r) => r.data.data as PoForReceipt),
    enabled: open && Boolean(activePoId),
  });

  const { data: users = [] } = useQuery({
    queryKey: ['users', 'grn-inspectors'],
    enabled: open,
    queryFn: async () => {
      const res = await apiClient.get('/admin/users/list');
      return (res.data.data ?? []) as { id: number; name: string; email?: string | null }[];
    },
  });

  const { data: orderOptions = [] } = useQuery({
    queryKey: ['purchaseOrders', 'for-grn'],
    enabled: open && !purchaseOrderId,
    queryFn: async () => {
      const res = await apiClient.get('/purchase-orders', { params: { limit: 100 } });
      return ((res.data.data ?? []) as PoOption[]).filter((order) =>
        RECEIVABLE_STATUSES.includes(order.status)
      );
    },
  });

  useEffect(() => {
    if (!open) return;
    setSelectedPoId(NONE);
    setReceivedDate(new Date().toISOString().slice(0, 10));
    setInspectedById(NONE);
    setInspectedBy('');
    setNotes('');
    setRows([]);
    setCreateAssets(false);
    setFormError('');
  }, [open]);

  // Seed editable lines from the order's outstanding quantities.
  useEffect(() => {
    if (!po) {
      setRows([]);
      return;
    }
    const outstanding = po.items.filter((item) => item.qty > item.receivedQty);
    setRows(
      outstanding.map((item) => {
        const remaining = item.qty - item.receivedQty;
        return {
          poItemId: item.id,
          description: item.description,
          orderedQty: item.qty,
          alreadyReceived: item.receivedQty,
          uom: item.uom || 'Unit',
          receivedQty: remaining,
          acceptedQty: remaining,
          rejectedQty: 0,
          rejectionReason: '',
        };
      })
    );
  }, [po]);

  const updateRow = (index: number, patch: Partial<ReceiptRow>) => {
    setRows((previous) =>
      previous.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row))
    );
  };

  /**
   * Received is the anchor: accepted and rejected can never exceed it. Typing
   * 0 received for a line that is not arriving must clear the accepted value
   * that was seeded for a full delivery.
   */
  const updateReceived = (index: number, raw: string) => {
    const receivedQty = raw === '' ? '' : Number(raw);
    const received = Number(receivedQty) || 0;
    setRows((previous) =>
      previous.map((row, rowIndex) =>
        rowIndex === index
          ? {
              ...row,
              receivedQty,
              acceptedQty: Math.min(Number(row.acceptedQty) || 0, received),
              rejectedQty: Math.min(Number(row.rejectedQty) || 0, received),
            }
          : row
      )
    );
  };

  const updateAccepted = (index: number, raw: string) => {
    const row = rows[index];
    const received = Number(row.receivedQty) || 0;
    const accepted = raw === '' ? '' : Math.min(Number(raw) || 0, received);
    updateRow(index, { acceptedQty: accepted });
  };

  const updateRejected = (index: number, raw: string) => {
    const row = rows[index];
    const received = Number(row.receivedQty) || 0;
    const rejected = raw === '' ? '' : Math.min(Number(raw) || 0, received);
    updateRow(index, { rejectedQty: rejected });
  };

  const createMutation = useMutation({
    mutationFn: () => {
      const items = rows
        .filter((row) => Number(row.receivedQty) > 0)
        .map((row) => ({
          poItemId: row.poItemId,
          description: row.description,
          orderedQty: row.orderedQty,
          receivedQty: Number(row.receivedQty) || 0,
          acceptedQty: Number(row.acceptedQty) || 0,
          rejectedQty: Number(row.rejectedQty) || 0,
          rejectionReason: row.rejectionReason.trim() || null,
        }));

      return apiClient.post('/goods-receipts', {
        purchaseOrderId: activePoId,
        receivedDate: receivedDate
          ? new Date(`${receivedDate}T00:00:00`).toISOString()
          : undefined,
        inspectedBy: inspectedBy.trim() || null,
        inspectionNotes: notes.trim() || null,
        createAssets: canRegisterAssets && createAssets,
        items,
      });
    },
    onSuccess: (response) => {
      queryClient.invalidateQueries({ queryKey: ['goodsReceipts'] });
      if (activePoId) {
        queryClient.invalidateQueries({ queryKey: ['purchaseOrder', activePoId] });
        queryClient.invalidateQueries({ queryKey: ['purchaseOrders'] });
      }
      onOpenChange(false);
      toast.success(
        `Goods receipt ${response.data?.data?.grnNumber ?? ''} recorded`.trim()
      );
    },
    onError: (err: any) =>
      setFormError(err.response?.data?.error || 'Could not record the goods receipt'),
  });

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormError('');

    if (!activePoId) {
      setFormError('Select the purchase order being received');
      return;
    }
    const receiving = rows.filter((row) => Number(row.receivedQty) > 0);
    if (receiving.length === 0) {
      setFormError('Enter the quantity received for at least one line');
      return;
    }
    for (const row of rows) {
      const received = Number(row.receivedQty) || 0;
      const accepted = Number(row.acceptedQty) || 0;
      const rejected = Number(row.rejectedQty) || 0;

      // A line that is not arriving in this delivery is simply skipped; its
      // seeded accepted quantity must not block the lines that did arrive.
      if (received === 0) continue;

      if (received > row.orderedQty - row.alreadyReceived) {
        setFormError(
          `"${row.description}" exceeds the outstanding quantity (${row.orderedQty - row.alreadyReceived})`
        );
        return;
      }
      if (accepted + rejected > received) {
        setFormError(
          `Accepted + rejected cannot exceed received for "${row.description}"`
        );
        return;
      }
    }

    createMutation.mutate();
  };

  const canReceive = Boolean(po && rows.length > 0);
  const acceptedUnits = rows
    .filter((row) => Number(row.receivedQty) > 0)
    .reduce((sum, row) => sum + (Number(row.acceptedQty) || 0), 0);

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Receive goods"
      description="Record what arrived against the purchase order; received quantities update the PO."
      maxWidth="xl"
      onSubmit={handleSubmit}
      submitLabel="Record receipt"
      isSubmitting={createMutation.isPending}
      submitDisabled={!canReceive}
    >
      {formError && (
        <div className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {formError}
        </div>
      )}

      {!purchaseOrderId && (
        <div className="space-y-2">
          <Label>Purchase order *</Label>
          <RichListBox
            value={selectedPoId}
            onChange={setSelectedPoId}
            placeholder="Select an approved purchase order"
            searchPlaceholder="Search by PO number or vendor…"
            emptyMessage="No approved purchase orders are awaiting delivery."
            items={[
              { value: NONE, label: 'No purchase order selected', icon: Ban },
              ...orderOptions.map((order) => ({
                value: String(order.id),
                label: order.poNumber,
                description: [
                  order.vendor?.name,
                  order.status.replace(/_/g, ' '),
                ]
                  .filter(Boolean)
                  .join(' · '),
                icon: PackageOpen,
              })),
            ]}
          />
        </div>
      )}

      {po && (
        <div className="flex flex-wrap items-center gap-3 rounded-md border px-3 py-2 text-sm dark:border-gray-700">
          <span className="font-mono font-medium">{po.poNumber}</span>
          <StatusBadge domain="po" value={po.status} />
          <span className="text-muted-foreground">{po.vendor?.name}</span>
        </div>
      )}

      {po && rows.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Deliveries can arrive separately: each receipt records what came in and reduces
          the outstanding quantity on this order.
        </p>
      )}

      {po && rows.length === 0 && (
        <div className="flex items-center gap-2 rounded-md border px-3 py-4 text-sm text-muted-foreground dark:border-gray-700">
          <PackageCheck className="h-4 w-4" />
          Everything on this order has already been received.
        </div>
      )}

      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-md border dark:border-gray-700">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Item</TableHead>
                <TableHead className="text-right">Ordered</TableHead>
                <TableHead className="text-right">Received so far</TableHead>
                <TableHead className="w-24 text-right">Received *</TableHead>
                <TableHead className="w-24 text-right">Accepted</TableHead>
                <TableHead className="w-24 text-right">Rejected</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row, index) => (
                <TableRow key={row.poItemId}>
                  <TableCell>
                    <p className="font-medium">{row.description}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {row.uom} · {row.orderedQty - row.alreadyReceived} outstanding
                    </p>
                    {Number(row.rejectedQty) > 0 && (
                      <Input
                        value={row.rejectionReason}
                        onChange={(event) =>
                          updateRow(index, { rejectionReason: event.target.value })
                        }
                        placeholder="Reason for rejection"
                        className="mt-1 h-7 text-xs"
                      />
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{row.orderedQty}</TableCell>
                  <TableCell className="text-right tabular-nums">{row.alreadyReceived}</TableCell>
                  <TableCell>
                    <Input
                      type="number"
                      min={0}
                      max={row.orderedQty - row.alreadyReceived}
                      value={row.receivedQty}
                      onChange={(event) => updateReceived(index, event.target.value)}
                      className="h-8 text-right"
                    />
                  </TableCell>
                  <TableCell>
                    <Input
                      type="number"
                      min={0}
                      value={row.acceptedQty}
                      onChange={(event) => updateAccepted(index, event.target.value)}
                      className="h-8 text-right"
                    />
                  </TableCell>
                  <TableCell>
                    <Input
                      type="number"
                      min={0}
                      value={row.rejectedQty}
                      onChange={(event) => updateRejected(index, event.target.value)}
                      className="h-8 text-right"
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {canRegisterAssets && rows.some((row) => Number(row.receivedQty) > 0) && (
        <label className="flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2.5 text-sm dark:border-gray-700">
          <input
            type="checkbox"
            checked={createAssets}
            onChange={(event) => setCreateAssets(event.target.checked)}
            className="mt-0.5 h-4 w-4 accent-primary"
          />
          <span>
            <span className="font-medium">Create company assets for accepted items</span>
            <span className="block text-xs text-muted-foreground">
              Adds {acceptedUnits} asset record
              {acceptedUnits === 1 ? '' : 's'} to the asset register, one per accepted
              unit.
            </span>
          </span>
        </label>
      )}

      <div className="space-y-4">
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label>Received date</Label>
            <DatePicker value={receivedDate} onChange={setReceivedDate} />
          </div>
          <div>
            <Label>Inspected by</Label>
          <RichListBox
            className="h-9"
            value={inspectedById}
            onChange={(value) => {
              setInspectedById(value);
              setInspectedBy(
                value === NONE
                  ? ''
                  : users.find((user) => String(user.id) === value)?.name ?? ''
              );
            }}
            placeholder="Select who checked the delivery"
            searchPlaceholder="Search people by name or email…"
            emptyMessage="No people found."
            items={[
              { value: NONE, label: 'Not recorded' },
              ...users.map((user) => ({
                value: String(user.id),
                label: user.name,
                description: user.email ?? undefined,
                icon: User,
              })),
            ]}
          />
          </div>
        </div>

        <div className="space-y-2">
          <Label>Inspection notes</Label>
          <Textarea
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            rows={2}
            placeholder="Condition on arrival, missing accessories, damage…"
          />
        </div>
      </div>
    </FormDialog>
  );
}
