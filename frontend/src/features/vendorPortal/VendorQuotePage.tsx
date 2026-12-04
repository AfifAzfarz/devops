import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  Paperclip,
  Send,
  Trash2,
} from 'lucide-react';
import toast from '@/lib/toast';
import { vendorPortalApi, type VendorRfqPayload } from '@/api/vendorPortal';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

type Attachment = {
  url: string;
  name: string;
  size?: number;
  mimeType?: string;
  path?: string;
};

function money(value: number, currency = 'MYR') {
  return new Intl.NumberFormat('en-MY', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
  }).format(Number(value) || 0);
}

/**
 * Public vendor quotation page.
 *
 * The URL token is the only credential; the page sends it in the Authorization
 * header and never touches the staff session. It renders only this vendor's
 * RFQ and their own existing quote — no competitor prices, internal notes or
 * staff navigation.
 */
export function VendorQuotePage() {
  const { token = '' } = useParams();
  const { data, isLoading, error } = useQuery({
    queryKey: ['vendor-rfq', token],
    queryFn: () => vendorPortalApi.getRfq(token),
    enabled: Boolean(token),
    retry: false,
  });

  if (!token) {
    return <PortalMessage title="Invalid link" text="This quotation link is missing its token." />;
  }

  if (isLoading) {
    return (
      <div className="min-h-screen bg-muted/30 p-4 sm:p-8">
        <div className="mx-auto max-w-4xl space-y-4">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-72 w-full" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    const message =
      (error as any)?.response?.data?.error ||
      'This quotation link is invalid or has expired.';
    return <PortalMessage title="Link unavailable" text={message} />;
  }

  return <QuoteForm token={token} data={data} />;
}

function PortalMessage({ title, text }: { title: string; text: string }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/30 p-4">
      <Card className="w-full max-w-md">
        <CardContent className="flex flex-col items-center py-12 text-center">
          <AlertCircle className="mb-3 h-10 w-10 text-destructive" />
          <p className="text-lg font-semibold">{title}</p>
          <p className="mt-1 text-sm text-muted-foreground">{text}</p>
        </CardContent>
      </Card>
    </div>
  );
}

function PortalHeader({ vendorName }: { vendorName: string }) {
  return (
    <header className="border-b border-gray-600 bg-background">
      <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-4 sm:px-6">
        <div className="flex items-center gap-2">
          <Building2 className="h-5 w-5 text-primary" />
          <span className="text-sm font-semibold">Vendor Quotation Portal</span>
        </div>
        <Badge variant="outline">{vendorName}</Badge>
      </div>
    </header>
  );
}

function QuoteForm({ token, data }: { token: string; data: VendorRfqPayload }) {
  const { rfq, vendor, existingQuote } = data;
  const closed = rfq.closingDate ? new Date(rfq.closingDate).getTime() < Date.now() : false;
  const awarded = existingQuote?.isAwarded ?? false;
  const disabled = closed || awarded;

  /** Set after a successful submit; replaces the form with a receipt view. */
  const [submitted, setSubmitted] = useState<{ quotedAmount: number } | null>(null);

  const existingPrices = new Map<number, number>(
    (existingQuote?.items ?? [])
      .filter((item) => item.rfqItemId != null)
      .map((item) => [item.rfqItemId as number, Number(item.unitPrice) || 0])
  );

  const [prices, setPrices] = useState<Record<number, number>>(() =>
    Object.fromEntries(rfq.items.map((item) => [item.id, existingPrices.get(item.id) ?? 0]))
  );
  const [validityDays, setValidityDays] = useState(existingQuote?.validityDays ?? '');
  const [deliveryDays, setDeliveryDays] = useState(existingQuote?.deliveryDays ?? '');
  const [paymentTerms, setPaymentTerms] = useState(existingQuote?.paymentTerms ?? '');
  const [remarks, setRemarks] = useState(existingQuote?.remarks ?? '');
  const [attachments, setAttachments] = useState<Attachment[]>(
    (existingQuote?.attachments as Attachment[]) ?? []
  );

  const total = rfq.items.reduce(
    (sum, item) => sum + item.qty * (Number(prices[item.id]) || 0),
    0
  );

  const MAX_ATTACHMENTS = 3;
  const attachmentsFull = attachments.length >= MAX_ATTACHMENTS;

  const uploadMutation = useMutation({
    mutationFn: (files: FileList) => vendorPortalApi.upload(token, files),
    onSuccess: (files) => {
      setAttachments((prev) => [...prev, ...files].slice(0, MAX_ATTACHMENTS));
      toast.success(`${files.length} file(s) attached`);
    },
    onError: (error: any) =>
      toast.error(error?.response?.data?.error || 'Could not upload the file'),
  });

  const submitMutation = useMutation({
    mutationFn: () =>
      vendorPortalApi.submitQuote(token, {
        items: rfq.items.map((item) => ({
          rfqItemId: item.id,
          unitPrice: Number(prices[item.id]) || 0,
        })),
        validityDays: validityDays === '' ? null : Number(validityDays),
        deliveryDays: deliveryDays === '' ? null : Number(deliveryDays),
        paymentTerms: paymentTerms || null,
        remarks: remarks || null,
        attachments,
      }),
    onSuccess: (result) => {
      setSubmitted({
        quotedAmount: Number(result?.data?.quotedAmount ?? total),
      });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    onError: (error: any) =>
      toast.error(error?.response?.data?.error || 'Could not submit the quotation'),
  });

  const handleSubmit = () => {
    if (rfq.items.some((item) => prices[item.id] === undefined || prices[item.id] === null)) {
      toast.error('Enter a unit price for every item');
      return;
    }
    if (total <= 0) {
      toast.error('The quotation total must be greater than zero');
      return;
    }
    submitMutation.mutate();
  };

  // A submitted quotation gets its own receipt page — staying on the form with
  // a toast made it look like nothing had been saved.
  if (submitted) {
    return (
      <div className="min-h-screen bg-muted/30 pb-10">
        <PortalHeader vendorName={vendor.name} />
        <main className="mx-auto max-w-2xl px-4 pt-10 sm:px-6">
          <Card>
            <CardContent className="flex flex-col items-center py-12 text-center">
              <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full border border-emerald-500/40">
                <CheckCircle2 className="h-8 w-8 text-emerald-600 dark:text-emerald-400" />
              </div>
              <h1 className="text-2xl font-bold tracking-tight">Quotation submitted</h1>
              <p className="mt-2 max-w-md text-sm text-muted-foreground">
                Thank you, {vendor.name}. Your quotation for{' '}
                <span className="font-medium text-foreground">{rfq.rfqNumber}</span> —{' '}
                {rfq.title} has been received by the procurement team.
              </p>

              <dl className="mt-6 w-full max-w-sm divide-y divide-border rounded-md border text-sm dark:border-gray-700">
                <div className="flex items-center justify-between px-4 py-2">
                  <dt className="text-muted-foreground">RFQ</dt>
                  <dd className="font-mono">{rfq.rfqNumber}</dd>
                </div>
                <div className="flex items-center justify-between px-4 py-2">
                  <dt className="text-muted-foreground">Quotation total</dt>
                  <dd className="font-semibold tabular-nums">
                    {money(submitted.quotedAmount)}
                  </dd>
                </div>
                <div className="flex items-center justify-between px-4 py-2">
                  <dt className="text-muted-foreground">Submitted</dt>
                  <dd>{new Date().toLocaleString()}</dd>
                </div>
              </dl>

              <p className="mt-5 max-w-md text-sm text-muted-foreground">
                {closed
                  ? 'The closing date has passed, so this quotation is final.'
                  : 'You can still revise your quotation until the closing date.'}
              </p>

              {!disabled && (
                <Button
                  variant="outline"
                  className="mt-4"
                  onClick={() => setSubmitted(null)}
                >
                  Revise quotation
                </Button>
              )}

              <p className="mt-6 max-w-md text-[11px] text-muted-foreground">
                You may close this page. Keep the emailed link — it is your only access to
                this quotation, and other vendors cannot see your prices.
              </p>
            </CardContent>
          </Card>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-muted/30 pb-10">
      <PortalHeader vendorName={vendor.name} />

      <main className="mx-auto max-w-4xl space-y-4 px-4 pt-6 sm:px-6">
        <div>
          <p className="font-mono text-xs text-muted-foreground">{rfq.rfqNumber}</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">{rfq.title}</h1>
          {rfq.description && (
            <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{rfq.description}</p>
          )}
          <p className="mt-2 text-sm text-muted-foreground">
            Closing:{' '}
            <span className="font-medium text-foreground">
              {rfq.closingDate
                ? new Date(rfq.closingDate).toLocaleString()
                : 'Not specified'}
            </span>
          </p>
          {closed && (
            <p className="mt-2 rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">
              The quotation closing date has passed.
            </p>
          )}
          {awarded && (
            <p className="mt-2 flex items-center gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/5 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4" /> This quotation has been awarded.
            </p>
          )}
          {existingQuote && !closed && !awarded && (
            <p className="mt-2 rounded-md border border-blue-500/30 bg-blue-500/5 px-3 py-2 text-sm text-blue-700 dark:text-blue-400">
              A quotation was already submitted. You can revise it until the closing date.
            </p>
          )}
        </div>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">RFQ items</CardTitle>
            <p className="text-xs text-muted-foreground">
              Enter your unit price for every item. Quantities are fixed by the RFQ.
            </p>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto rounded-lg border border-gray-700">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10">#</TableHead>
                    <TableHead>Item</TableHead>
                    <TableHead className="text-right">Qty</TableHead>
                    <TableHead>UoM</TableHead>
                    <TableHead className="w-36">Unit price (MYR) *</TableHead>
                    <TableHead className="text-right">Line total</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rfq.items.map((item, index) => (
                    <TableRow key={item.id}>
                      <TableCell className="text-muted-foreground">{index + 1}</TableCell>
                      <TableCell>
                        <p className="text-sm font-medium">{item.description}</p>
                        {item.specification && (
                          <p className="mt-0.5 text-[11px] text-muted-foreground">
                            {item.specification}
                          </p>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{item.qty}</TableCell>
                      <TableCell>{item.uom || '—'}</TableCell>
                      <TableCell>
                        <Input
                          type="number"
                          min="0"
                          step="0.01"
                          value={prices[item.id] || ''}
                          onChange={(event) =>
                            setPrices((prev) => ({
                              ...prev,
                              [item.id]: Number(event.target.value) || 0,
                            }))
                          }
                          disabled={disabled}
                          className="h-8 text-right"
                        />
                      </TableCell>
                      <TableCell className="text-right font-medium tabular-nums">
                        {money(item.qty * (Number(prices[item.id]) || 0))}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <div className="mt-3 flex items-center justify-end gap-2">
              <span className="text-sm text-muted-foreground">Quotation total</span>
              <span className="text-lg font-bold tabular-nums">{money(total)}</span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Commercial terms</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Validity (days)</Label>
                <Input
                  type="number"
                  min="1"
                  value={validityDays}
                  onChange={(event) => setValidityDays(event.target.value as any)}
                  disabled={disabled}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Delivery (days)</Label>
                <Input
                  type="number"
                  min="1"
                  value={deliveryDays}
                  onChange={(event) => setDeliveryDays(event.target.value as any)}
                  disabled={disabled}
                />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label>Payment terms</Label>
                <Input
                  value={paymentTerms ?? ''}
                  onChange={(event) => setPaymentTerms(event.target.value)}
                  placeholder="e.g. 30 days from invoice"
                  disabled={disabled}
                />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label>Remarks</Label>
                <Textarea
                  value={remarks ?? ''}
                  onChange={(event) => setRemarks(event.target.value)}
                  placeholder="Qualifications, exclusions, warranty notes"
                  rows={3}
                  disabled={disabled}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label>Proposal / quotation documents</Label>
              <label className="flex cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed px-3 py-3 text-sm text-muted-foreground hover:bg-muted/40 dark:border-gray-600">
                <Paperclip className="h-4 w-4" />
                {uploadMutation.isPending
                  ? 'Uploading…'
                  : attachmentsFull
                    ? `Maximum ${MAX_ATTACHMENTS} documents attached`
                    : 'Attach PDF, image or Word document'}
                <input
                  type="file"
                  multiple
                  accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx"
                  className="hidden"
                  disabled={disabled || uploadMutation.isPending || attachmentsFull}
                  onChange={(event) => {
                    if (event.target.files?.length) {
                      uploadMutation.mutate(event.target.files);
                    }
                    event.target.value = '';
                  }}
                />
              </label>
              {attachments.length > 0 && (
                <div className="space-y-1">
                  {attachments.map((file, index) => (
                    <div
                      key={`${file.url}-${index}`}
                      className="flex items-center justify-between rounded-md border px-3 py-1.5 text-sm"
                    >
                      <span className="truncate">{file.name}</span>
                      {!disabled && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-6 w-6 p-0"
                          onClick={() =>
                            setAttachments((prev) =>
                              prev.filter((_, fileIndex) => fileIndex !== index)
                            )
                          }
                        >
                          <Trash2 className="h-3.5 w-3.5 text-destructive" />
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <Button
              className="w-full"
              size="lg"
              onClick={handleSubmit}
              disabled={disabled || submitMutation.isPending}
            >
              <Send className="mr-2 h-4 w-4" />
              {submitMutation.isPending
                ? 'Submitting…'
                : existingQuote
                  ? 'Update quotation'
                  : 'Submit quotation'}
            </Button>
            <p className="text-center text-[11px] text-muted-foreground">
              Your quotation is visible only to the procurement team. Other vendors cannot
              see your prices.
            </p>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
