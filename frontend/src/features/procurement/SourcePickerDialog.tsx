import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Inbox, Loader2, Search } from 'lucide-react';
import apiClient from '@/api/client';
import { formatMYR } from '@/lib/format';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { StatusBadge } from '@/components/ui/status-badge';
import { useReferenceData, toSelectOptions } from '@/hooks/useReferenceData';

/**
 * Searchable, paginated source picker.
 *
 * Both the RFQ form (start from a requisition) and the PO form (start from an
 * awarded RFQ or a requisition) need to browse records that will keep growing.
 * A flat `<Select>` or an inline list does not survive a few hundred rows, so
 * the pickers share this dialog: server-side search + filters + pagination,
 * one page at a time.
 *
 * Rows are a list, not a table: the reference is never squeezed into a narrow
 * column, the purpose gets the full width, and the supporting facts (division,
 * budget line, date, amount) sit on a quiet second line. More information
 * survives at every window width, and a row stays a comfortable click target.
 */

export type SourcePickerMode = 'awarded-rfq' | 'po-requisition' | 'rfq-requisition';

export interface PickerRequisition {
  id: number;
  referenceNumber?: string | null;
  purpose?: string | null;
  division?: string | null;
  status: string;
  totalEstimatedCost?: number | string;
  requestedByName?: string | null;
  createdAt?: string;
  budgetLineItem?: { id: number; category: string; description: string } | null;
  items?: {
    id: number;
    description: string;
    qty: number;
    unitPrice: number | string;
    uom: string | null;
    remark: string | null;
  }[];
}

export interface PickerRfq {
  id: number;
  rfqNumber: string;
  title: string;
  closingDate?: string | null;
  quotations: {
    id: number;
    vendorId: number;
    quotedAmount: number | string;
    isAwarded: boolean;
    vendor?: { id: number; name: string } | null;
  }[];
}

export type SourceSelection =
  | { kind: 'requisition'; requisition: PickerRequisition }
  | { kind: 'rfq'; rfq: PickerRfq };

interface SourcePickerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: SourcePickerMode;
  onSelect: (selection: SourceSelection) => void;
}

const PAGE_SIZE = 8;

const MODE_COPY: Record<
  SourcePickerMode,
  { title: string; description: string; empty: string }
> = {
  'awarded-rfq': {
    title: 'Select an awarded RFQ',
    description:
      'The vendor and the line prices are taken from the winning quotation. RFQs that already have a purchase order are not listed.',
    empty: 'No awarded RFQs are waiting for a purchase order.',
  },
  'po-requisition': {
    title: 'Select a requisition',
    description:
      'Approved requisitions can source a purchase order. The vendor is chosen separately.',
    empty: 'No approved requisitions found.',
  },
  'rfq-requisition': {
    title: 'Select a requisition',
    description:
      'Items are copied from the requisition and stay editable in the RFQ. Requisitions that already have an RFQ, or were routed to direct purchase, are not listed.',
    empty: 'No approved requisition is available for a new RFQ.',
  },
};

function formatDate(value?: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString();
}

/** Quiet second line: division · budget line · date, skipping empty fields. */
function MetaLine({ items }: { items: (string | null | undefined)[] }) {
  const shown = items.filter((value): value is string => Boolean(value && value.trim()));
  if (shown.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
      {shown.map((value, index) => (
        <span key={`${value}-${index}`} className="inline-flex min-w-0 items-center gap-2">
          {index > 0 && <span aria-hidden>·</span>}
          <span className="truncate">{value}</span>
        </span>
      ))}
    </div>
  );
}

export function SourcePickerDialog({
  open,
  onOpenChange,
  mode,
  onSelect,
}: SourcePickerDialogProps) {
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [division, setDivision] = useState('all');
  const [page, setPage] = useState(1);

  const { data: divisionData } = useReferenceData('division');
  const divisionOptions = toSelectOptions(divisionData);

  // A keystroke should not fire a request; 350 ms is long enough to finish a
  // reference number and short enough to feel immediate.
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 350);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, division, mode]);

  useEffect(() => {
    if (!open) return;
    setSearch('');
    setDebouncedSearch('');
    setDivision('all');
    setPage(1);
  }, [open]);

  const { data, isFetching } = useQuery({
    queryKey: ['source-picker', mode, debouncedSearch, division, page],
    enabled: open,
    placeholderData: (previous) => previous,
    queryFn: async () => {
      if (mode === 'awarded-rfq') {
        const res = await apiClient.get('/rfq', {
          params: {
            status: 'awarded',
            unpurchased: 'true',
            search: debouncedSearch || undefined,
            page,
            limit: PAGE_SIZE,
          },
        });
        return {
          rows: (res.data?.data ?? []) as PickerRfq[],
          total: Number(res.data?.meta?.total ?? 0),
          lastPage: Number(res.data?.meta?.lastPage ?? 1),
        };
      }

      const res = await apiClient.get('/requisitions', {
        params: {
          status: mode === 'po-requisition' ? 'approved,in_procurement' : 'approved',
          ...(mode === 'rfq-requisition'
            ? { withoutRfq: 'true', sourcingMethod: 'rfq' }
            : {}),
          search: debouncedSearch || undefined,
          division: division === 'all' ? undefined : division,
          page,
          limit: PAGE_SIZE,
        },
      });
      return {
        rows: (res.data?.data ?? []) as PickerRequisition[],
        total: Number(res.data?.meta?.total ?? 0),
        lastPage: Number(res.data?.meta?.lastPage ?? 1),
      };
    },
  });

  const rows = data?.rows ?? [];
  const total = data?.total ?? 0;
  const lastPage = Math.max(1, data?.lastPage ?? 1);
  const copy = MODE_COPY[mode];

  const choose = (selection: SourceSelection) => {
    onSelect(selection);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] w-full max-w-4xl flex-col gap-0 overflow-hidden border p-0 dark:border-gray-700">
        <DialogHeader className="shrink-0 px-6 pb-2 pr-12 pt-6">
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>

        <div className="flex shrink-0 flex-col gap-2 px-6 pb-3 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={
                mode === 'awarded-rfq'
                  ? 'Search by RFQ number or title…'
                  : 'Search by reference, purpose, division or requester…'
              }
              className="pl-8"
              autoFocus
            />
          </div>
          {mode !== 'awarded-rfq' && (
            <div className="sm:w-52">
              <Select value={division} onValueChange={setDivision}>
                <SelectTrigger aria-label="Filter by division">
                  <SelectValue placeholder="All divisions" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All divisions</SelectItem>
                  {divisionOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-6">
          <div className="overflow-hidden rounded-md border dark:border-gray-700">
            {isFetching && rows.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-sm text-muted-foreground">
                <Loader2 className="mb-2 h-4 w-4 animate-spin" />
                Loading…
              </div>
            ) : rows.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <Inbox className="mb-2 h-5 w-5 text-muted-foreground" />
                <p className="text-sm text-muted-foreground">{copy.empty}</p>
                {debouncedSearch && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Nothing matches “{debouncedSearch}”.
                  </p>
                )}
              </div>
            ) : mode === 'awarded-rfq' ? (
              <ul className="divide-y divide-border">
                {(rows as PickerRfq[]).map((rfq) => {
                  const awarded = rfq.quotations.find((quote) => quote.isAwarded);
                  const vendorName = awarded?.vendor?.name;

                  return (
                    <li key={rfq.id}>
                      <button
                        type="button"
                        onClick={() => choose({ kind: 'rfq', rfq })}
                        className="flex w-full items-start gap-4 px-4 py-3 text-left transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="whitespace-nowrap font-mono text-sm font-medium">
                              {rfq.rfqNumber}
                            </span>
                            <Badge variant="outline">awarded</Badge>
                          </div>
                          <p className="truncate text-sm text-foreground">{rfq.title}</p>
                          <MetaLine
                            items={[
                              vendorName ? `Awarded to ${vendorName}` : null,
                              rfq.closingDate
                                ? `Closed ${formatDate(rfq.closingDate)}`
                                : null,
                            ]}
                          />
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="text-sm font-semibold tabular-nums">
                            {formatMYR(Number(awarded?.quotedAmount ?? 0))}
                          </p>
                          <p className="text-[11px] text-muted-foreground">Quoted</p>
                        </div>
                        <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <ul className="divide-y divide-border">
                {(rows as PickerRequisition[]).map((requisition) => (
                  <li key={requisition.id}>
                    <button
                      type="button"
                      onClick={() => choose({ kind: 'requisition', requisition })}
                      className="flex w-full items-start gap-4 px-4 py-3 text-left transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="whitespace-nowrap font-mono text-sm font-medium">
                            {requisition.referenceNumber ?? `#${requisition.id}`}
                          </span>
                          <StatusBadge domain="requisition" value={requisition.status} />
                          {requisition.division && (
                            <span className="text-xs text-muted-foreground">
                              {requisition.division}
                            </span>
                          )}
                        </div>
                        <p className="truncate text-sm text-foreground">
                          {requisition.purpose || 'No purpose recorded'}
                        </p>
                        <MetaLine
                          items={[
                            requisition.budgetLineItem
                              ? `${requisition.budgetLineItem.category} — ${requisition.budgetLineItem.description}`
                              : null,
                            requisition.requestedByName
                              ? `Raised by ${requisition.requestedByName}`
                              : null,
                            formatDate(requisition.createdAt),
                          ]}
                        />
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-sm font-semibold tabular-nums">
                          {formatMYR(Number(requisition.totalEstimatedCost ?? 0))}
                        </p>
                        <p className="text-[11px] text-muted-foreground">Estimated</p>
                      </div>
                      <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <DialogFooter className="shrink-0 flex-row items-center justify-between px-6 pb-6 pt-3 sm:justify-between">
          <span className="text-xs text-muted-foreground">
            {total === 0 ? 'No records' : `${total} record${total === 1 ? '' : 's'}`}
            {isFetching && rows.length > 0 && (
              <Loader2 className="ml-2 inline h-3 w-3 animate-spin" />
            )}
          </span>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((value) => Math.max(1, value - 1))}
            >
              <ChevronLeft className="h-4 w-4" />
              Previous
            </Button>
            <span className="min-w-[5.5rem] text-center text-xs text-muted-foreground">
              Page {page} of {lastPage}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={page >= lastPage}
              onClick={() => setPage((value) => Math.min(lastPage, value + 1))}
            >
              Next
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
