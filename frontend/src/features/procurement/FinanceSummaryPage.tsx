import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import apiClient from '@/api/client';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { formatMYR } from '@/lib/format';
import { useReferenceData, toSelectOptions } from '@/hooks/useReferenceData';

interface SummaryPayload {
  totals: {
    budgetAllocated: number;
    budgetUtilized: number;
    budgetAvailable: number;
    committed: number;
    committedPO: number;
    committedDP: number;
    paid: number;
    pendingPayment: number;
    outstanding: number;
  };
  pending: {
    requisitions: number;
    rfqs: number;
    purchaseOrders: number;
    payments: number;
    goodsReceipts: number;
  };
  monthlyPayments: { key: string; label: string; paid: number }[];
  paymentByMethod: { method: string; total: number }[];
  committedByDepartment: { division: string; total: number }[];
  topVendors: { name: string; total: number }[];
}

const PAID_COLOR = '#ef4444';

/**
 * Finance & procurement summary.
 *
 * A single accounting read: money budgeted, committed, paid and outstanding,
 * with the work queue beside it. No editing lives here — the source modules
 * stay the systems of record.
 */
export function FinanceSummaryPage() {
  const navigate = useNavigate();
  const { data: methodData } = useReferenceData('payment_method');
  const methodOptions = toSelectOptions(methodData);

  const { data, isLoading } = useQuery({
    queryKey: ['procurement-summary'],
    queryFn: () =>
      apiClient.get('/procurement-summary').then((r) => r.data.data as SummaryPayload),
  });

  if (isLoading || !data) {
    return (
      <div className="space-y-6">
        <PageHeader title="Summary" description="Finance and procurement at a glance" />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-28 w-full" />
          ))}
        </div>
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }

  const { totals, pending } = data;
  const utilisation =
    totals.budgetAllocated > 0
      ? Math.min(100, Math.round((totals.budgetUtilized / totals.budgetAllocated) * 100))
      : 0;
  const paidShare =
    totals.committed > 0 ? Math.min(100, Math.round((totals.paid / totals.committed) * 100)) : 0;

  const methodLabel = (value: string) =>
    methodOptions.find((option) => option.value === value)?.label ?? value;

  const maxDepartment = Math.max(1, ...data.committedByDepartment.map((row) => row.total));
  const methodTotal = data.paymentByMethod.reduce((sum, row) => sum + row.total, 0) || 1;

  const queue = [
    {
      label: 'Requisitions awaiting approval',
      value: pending.requisitions,
      to: '/approvals',
    },
    { label: 'RFQs receiving quotations', value: pending.rfqs, to: '/procurement/rfq' },
    { label: 'POs awaiting approval', value: pending.purchaseOrders, to: '/procurement/purchase-orders' },
    { label: 'Payments awaiting approval', value: pending.payments, to: '/procurement/payments' },
    { label: 'Goods receipts pending inspection', value: pending.goodsReceipts, to: '/procurement/goods-receipts' },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Summary"
        description="Money budgeted, committed and paid across finance and procurement"
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-lg border dark:border-gray-800 bg-card p-5">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">
            Budget allocated
          </p>
          <p className="mt-2 text-2xl font-bold tabular-nums">
            {formatMYR(totals.budgetAllocated)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {formatMYR(totals.budgetAvailable)} available · {utilisation}% used
          </p>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-sky-500"
              style={{ width: `${utilisation}%` }}
            />
          </div>
        </div>

        <div className="rounded-lg border dark:border-gray-800 bg-card p-5">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">Committed</p>
          <p className="mt-2 text-2xl font-bold tabular-nums">
            {formatMYR(totals.committed)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            PO {formatMYR(totals.committedPO)} · Direct {formatMYR(totals.committedDP)}
          </p>
        </div>

        <div className="rounded-lg border dark:border-gray-800 bg-card p-5">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">
            Paid to date
          </p>
          <p className="mt-2 text-2xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
            {formatMYR(totals.paid)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {paidShare}% of committed · {formatMYR(totals.pendingPayment)} pending approval
          </p>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-emerald-500"
              style={{ width: `${paidShare}%` }}
            />
          </div>
        </div>

        <div className="rounded-lg border dark:border-gray-800 bg-card p-5">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">
            Outstanding
          </p>
          <p className="mt-2 text-2xl font-bold tabular-nums">{formatMYR(totals.outstanding)}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Committed but not yet paid
          </p>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Cash out — last six months</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.monthlyPayments} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} className="stroke-border" />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={11} />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    fontSize={11}
                    width={70}
                    tickFormatter={(value) => formatMYR(Number(value))}
                  />
                  <Tooltip
                    formatter={(value) => formatMYR(Number(value))}
                    contentStyle={{ borderRadius: 8, fontSize: 12 }}
                  />
                  <Bar dataKey="paid" name="Paid" fill={PAID_COLOR} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Work in flight</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            {queue.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => navigate(item.to)}
                className="flex w-full items-center justify-between rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-muted/60"
              >
                <span className="text-muted-foreground">{item.label}</span>
                <span className="tabular-nums font-semibold">{item.value}</span>
              </button>
            ))}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Committed by department</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {data.committedByDepartment.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                No commitments recorded yet.
              </p>
            ) : (
              data.committedByDepartment.map((row) => (
                <div key={row.division} className="space-y-1">
                  <div className="flex items-center justify-between text-sm">
                    <span className="truncate">{row.division}</span>
                    <span className="tabular-nums font-medium">{formatMYR(row.total)}</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-sky-500"
                      style={{ width: `${Math.round((row.total / maxDepartment) * 100)}%` }}
                    />
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Paid by method</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {data.paymentByMethod.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                No payments recorded yet.
              </p>
            ) : (
              data.paymentByMethod.map((row) => (
                <div key={row.method} className="space-y-1">
                  <div className="flex items-center justify-between text-sm">
                    <span>{methodLabel(row.method)}</span>
                    <span className="tabular-nums font-medium">{formatMYR(row.total)}</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-emerald-500"
                      style={{ width: `${Math.round((row.total / methodTotal) * 100)}%` }}
                    />
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Top vendors by paid amount</CardTitle>
        </CardHeader>
        <CardContent>
          {data.topVendors.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">
              No paid vendors yet.
            </p>
          ) : (
            <div className="divide-y divide-border">
              {data.topVendors.map((vendor) => (
                <div
                  key={vendor.name}
                  className="flex items-center justify-between py-2 text-sm"
                >
                  <span className="truncate">{vendor.name}</span>
                  <span className="tabular-nums font-medium">{formatMYR(vendor.total)}</span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
