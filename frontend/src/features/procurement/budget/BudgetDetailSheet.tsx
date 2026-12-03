import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Pencil,
  Send,
  ShieldCheck,
  Trash2,
  UserCog,
  XCircle,
} from 'lucide-react';
import toast from '@/lib/toast';
import { budgetApi, budgetErrorMessage } from '@/api/budget';
import { useAuth } from '@/hooks/useAuth';
import { useReferenceData, toSelectOptions } from '@/hooks/useReferenceData';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ProgressBar } from '@/components/progress-bar';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/ui/status-badge';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { BudgetItem } from '@/types';
import { BudgetDecisionDialog, type BudgetDecisionMode } from './BudgetDecisionDialog';
import { BudgetExpendituresSection } from './BudgetExpendituresSection';
import { BudgetRevisionTimeline } from './BudgetRevisionTimeline';

const EDITABLE = new Set(['draft', 'amendment_requested', 'request', 'active', 'closed']);
const DELETABLE = new Set(['draft', 'amendment_requested', 'rejected', 'request']);
const DECIDABLE = new Set(['submitted', 'request']);

/**
 * The budget record in one drawer: summary, requested items, expenditures and
 * the full revision timeline, with the actions that are legal for its current
 * status and the viewer's permissions.
 */
export function BudgetDetailSheet({
  budgetId,
  open,
  onOpenChange,
  onEdit,
}: {
  budgetId: number | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onEdit: (item: BudgetItem) => void;
}) {
  const queryClient = useQueryClient();
  const { can } = useAuth();
  const canManage = can('budget.manage');
  const canApprove = can('budget.approve');
  const [decision, setDecision] = useState<BudgetDecisionMode | null>(null);

  const { data: budget, isLoading } = useQuery({
    queryKey: ['budget-detail', budgetId],
    queryFn: () => budgetApi.get(budgetId!),
    enabled: open && !!budgetId,
  });

  const { data: categoryData } = useReferenceData('budget_category');
  const categories = toSelectOptions(categoryData);
  const categoryLabel = (value: string) =>
    categories.find((category) => category.value === value)?.label ?? value;

  const { data: divisionData } = useReferenceData('division');
  const divisions = toSelectOptions(divisionData);
  const divisionLabel = (value: string) =>
    divisions.find((division) => division.value === value)?.label ?? value;

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['budget-detail', budgetId] });
    queryClient.invalidateQueries({ queryKey: ['budget'] });
    queryClient.invalidateQueries({ queryKey: ['budget-summary'] });
    queryClient.invalidateQueries({ queryKey: ['budget-fiscal-years'] });
    queryClient.invalidateQueries({ queryKey: ['budget-options'] });
  };

  const submitMutation = useMutation({
    mutationFn: () => budgetApi.submit(budgetId!),
    onSuccess: () => {
      invalidate();
      toast.success(
        budget?.status === 'amendment_requested' ? 'Budget resubmitted' : 'Budget submitted'
      );
    },
    onError: (error: any) => toast.error(budgetErrorMessage(error, 'Could not submit budget')),
  });

  const deleteMutation = useMutation({
    mutationFn: () => budgetApi.remove(budgetId!),
    onSuccess: () => {
      invalidate();
      toast.success('Budget deleted');
      onOpenChange(false);
    },
    onError: (error: any) => toast.error(budgetErrorMessage(error, 'Could not delete budget')),
  });

  const formatMoney = (value: number | string) =>
    new Intl.NumberFormat('en-MY', {
      style: 'currency',
      currency: budget?.currency || 'MYR',
      minimumFractionDigits: 2,
    }).format(Number(value) || 0);

  const lines = budget?.lines ?? [];
  const allocated = Number(budget?.allocatedBudget) || 0;
  const utilized = Number(budget?.utilizedBudget) || 0;
  const balance = allocated - utilized;
  const utilizationPercent = allocated > 0 ? (utilized / allocated) * 100 : 0;

  // Requisition spend grouped by the budget line each request taps. The
  // approved requisitions are the expenditure source, so this is the line-level
  // view of the same money shown in the summary.
  const lineSpend = useMemo(() => {
    const map = new Map<number, number>();
    for (const requisition of budget?.requisitions ?? []) {
      if (requisition.budgetLineItemId == null) continue;
      map.set(
        requisition.budgetLineItemId,
        (map.get(requisition.budgetLineItemId) ?? 0) +
          (Number(requisition.totalEstimatedCost) || 0)
      );
    }
    return map;
  }, [budget]);

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent className="sm:max-w-2xl lg:max-w-3xl">
          <SheetHeader>
            <SheetTitle className="pr-8">
              {budget?.description ?? 'Budget request'}
            </SheetTitle>
            <SheetDescription>
              {budget ? (
                <span className="flex flex-wrap items-center gap-2">
                  <StatusBadge domain="budget" value={budget.status} />
                  <span>
                    FY {budget.fiscalYear || '—'} ·{' '}
                    {budget.internalProject
                      ? `Programme · ${budget.internalProject.name}`
                      : divisionLabel(budget.division)}
                  </span>
                </span>
              ) : (
                'Loading budget…'
              )}
            </SheetDescription>
          </SheetHeader>

          <SheetBody className="space-y-5">
            {isLoading || !budget ? (
              <div className="space-y-3">
                <Skeleton className="h-24 w-full" />
                <Skeleton className="h-40 w-full" />
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-lg border border-border/60 p-3">
                    <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                      Allocated
                    </p>
                    <p className="mt-1 text-base font-semibold tabular-nums">
                      {formatMoney(allocated)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border/60 p-3">
                    <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                      Utilized
                    </p>
                    <p className="mt-1 text-base font-semibold tabular-nums">
                      {formatMoney(utilized)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border/60 p-3">
                    <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                      Balance
                    </p>
                    <p className="mt-1 text-base font-semibold tabular-nums">
                      {formatMoney(balance)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border/60 p-3">
                    <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                      Utilization
                    </p>
                    <p className="mt-1 text-base font-semibold tabular-nums">
                      {utilizationPercent.toFixed(1)}%
                    </p>
                    <ProgressBar value={utilizationPercent} tone="auto" className="mt-1.5" />
                  </div>
                </div>

                <div className="grid gap-3 rounded-lg border border-border/60 bg-muted/20 p-3 text-sm sm:grid-cols-2">
                  <div>
                    <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                      Requested by
                    </p>
                    <p className="font-medium">
                      {budget.requestedBy?.name ?? budget.requestor}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                      Currency
                    </p>
                    <p className="font-medium">{budget.currency}</p>
                  </div>
                  {budget.submittedAt && (
                    <div>
                      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                        Submitted
                      </p>
                      <p className="font-medium">
                        {new Date(budget.submittedAt).toLocaleString()}
                        {budget.submittedBy ? ` · ${budget.submittedBy.name}` : ''}
                      </p>
                    </div>
                  )}
                  {budget.approvedAt && (
                    <div>
                      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                        Approved
                      </p>
                      <p className="font-medium">
                        {new Date(budget.approvedAt).toLocaleString()}
                        {budget.approvedBy ? ` · ${budget.approvedBy.name}` : ''}
                      </p>
                    </div>
                  )}
                  {budget.reviewComment && (
                    <div className="sm:col-span-2">
                      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                        Reviewer comment
                      </p>
                      <p className="font-medium">{budget.reviewComment}</p>
                    </div>
                  )}
                  {budget.details && (
                    <div className="sm:col-span-2">
                      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                        Purpose
                      </p>
                      <p>{budget.details}</p>
                    </div>
                  )}
                </div>

                <section className="space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-semibold">Budget items</p>
                    <Badge variant="secondary">
                      {lines.length} item{lines.length === 1 ? '' : 's'}
                    </Badge>
                  </div>
                  <div className="overflow-x-auto rounded-lg border border-border/50">
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-muted/40 hover:bg-muted/40">
                          <TableHead className="w-10">#</TableHead>
                          <TableHead>Category</TableHead>
                          <TableHead>Item</TableHead>
                          <TableHead className="text-right">Requested amount</TableHead>
                          <TableHead className="text-right">Requisition spend</TableHead>
                          <TableHead>Remark</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {lines.map((line, index) => (
                          <TableRow key={line.id ?? index}>
                            <TableCell className="text-muted-foreground">{index + 1}</TableCell>
                            <TableCell>
                              <Badge variant="outline">{categoryLabel(line.category)}</Badge>
                            </TableCell>
                            <TableCell className="text-sm">{line.description || '—'}</TableCell>
                            <TableCell className="text-right font-medium tabular-nums">
                              {formatMoney(Number(line.qty) * Number(line.unitPrice))}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {line.id > 0 ? (
                                <span
                                  className={
                                    (lineSpend.get(line.id) ?? 0) >
                                    Number(line.qty) * Number(line.unitPrice)
                                      ? 'font-medium text-destructive'
                                      : ''
                                  }
                                >
                                  {formatMoney(lineSpend.get(line.id) ?? 0)}
                                </span>
                              ) : (
                                '—'
                              )}
                            </TableCell>
                            <TableCell className="text-xs">
                              {line.remark || '—'}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </section>

                <BudgetExpendituresSection budget={budget} />

                <section className="space-y-2">
                  <p className="text-sm font-semibold">Request history</p>
                  <BudgetRevisionTimeline
                    revisions={budget.revisions ?? []}
                    currency={budget.currency}
                  />
                </section>
              </>
            )}
          </SheetBody>

          {budget && (
            <SheetFooter className="flex-wrap">
              {canManage && DELETABLE.has(budget.status) && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-destructive"
                  onClick={() => {
                    if (confirm('Delete this budget request?')) deleteMutation.mutate();
                  }}
                  disabled={deleteMutation.isPending}
                >
                  <Trash2 className="mr-1.5 h-4 w-4" />
                  Delete
                </Button>
              )}

              <div className="ml-auto flex flex-wrap gap-2">
                {canManage && EDITABLE.has(budget.status) && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        onEdit(budget);
                        onOpenChange(false);
                      }}
                    >
                      <Pencil className="mr-1.5 h-4 w-4" />
                      Edit
                    </Button>
                    {(budget.status === 'draft' || budget.status === 'amendment_requested') && (
                      <Button
                        size="sm"
                        onClick={() => submitMutation.mutate()}
                        disabled={submitMutation.isPending}
                      >
                        <Send className="mr-1.5 h-4 w-4" />
                        {budget.status === 'amendment_requested' ? 'Resubmit' : 'Submit'}
                      </Button>
                    )}
                  </>
                )}

                {canApprove && DECIDABLE.has(budget.status) && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setDecision('amend')}
                    >
                      <UserCog className="mr-1.5 h-4 w-4" />
                      Request amendment
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="text-destructive"
                      onClick={() => setDecision('reject')}
                    >
                      <XCircle className="mr-1.5 h-4 w-4" />
                      Reject
                    </Button>
                    <Button size="sm" onClick={() => setDecision('approve')}>
                      <ShieldCheck className="mr-1.5 h-4 w-4" />
                      Approve
                    </Button>
                  </>
                )}
              </div>
            </SheetFooter>
          )}
        </SheetContent>
      </Sheet>

      {budget && decision && (
        <BudgetDecisionDialog
          budgetId={budget.id}
          budgetDescription={budget.description}
          mode={decision}
          onClose={() => setDecision(null)}
          onDone={() => invalidate()}
        />
      )}
    </>
  );
}
