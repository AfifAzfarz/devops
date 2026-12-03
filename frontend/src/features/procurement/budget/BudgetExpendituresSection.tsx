import { ArrowRight, Package } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useReferenceData, toSelectOptions } from '@/hooks/useReferenceData';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/ui/status-badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatDate, requisitionRef } from '@/lib/utils';
import type { BudgetItem } from '@/types';

/**
 * Budget expenditure.
 *
 * Spend is not entered by hand: an approved requisition charged to this budget
 * is the expenditure. The list is read-only and links back to the requisition
 * register; the budget's utilised total is maintained by the approval engine.
 * Legacy `BudgetExpenditure` rows are shown separately so nothing disappears,
 * but the page no longer offers manual add/delete.
 */
export function BudgetExpendituresSection({ budget }: { budget: BudgetItem }) {
  const navigate = useNavigate();
  const { data: categoryData } = useReferenceData('budget_category');
  const categories = toSelectOptions(categoryData);
  const categoryLabel = (value: string) =>
    categories.find((category) => category.value === value)?.label ?? value;
  const requisitions = budget.requisitions ?? [];
  const legacy = budget.expenditures ?? [];
  const utilized = Number(budget.utilizedBudget) || 0;

  const formatMoney = (value: number) =>
    new Intl.NumberFormat('en-MY', {
      style: 'currency',
      currency: budget.currency || 'MYR',
      minimumFractionDigits: 2,
    }).format(Number(value) || 0);

  const requisitionTotal = requisitions.reduce(
    (sum, requisition) => sum + (Number(requisition.totalEstimatedCost) || 0),
    0
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold">Expenditures from requisitions</p>
          <p className="text-xs text-muted-foreground">
            Approved requisitions charged to this budget. Spend is recorded from the
            requisition, not entered manually.
          </p>
        </div>
        <Badge variant="secondary">
          {requisitions.length} requisition{requisitions.length === 1 ? '' : 's'}
        </Badge>
      </div>

      {requisitions.length === 0 ? (
        <p className="rounded-md border border-dashed border-border/60 py-7 text-center text-xs text-muted-foreground">
          No approved requisitions have been charged to this budget yet.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border/50">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/40 hover:bg-muted/40">
                <TableHead>Reference</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Purpose / items</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {requisitions.map((requisition) => (
                <TableRow key={requisition.id}>
                  <TableCell className="font-mono text-xs">
                    {requisitionRef(requisition)}
                  </TableCell>
                  <TableCell className="text-xs">
                    {formatDate(requisition.approvedByDate ?? requisition.createdAt)}
                  </TableCell>
                  <TableCell>
                    <p className="text-xs">
                      {requisition.purpose ||
                        requisition.items
                          .map((item) => item.description)
                          .filter(Boolean)
                          .slice(0, 2)
                          .join(', ') ||
                        '—'}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {requisition.items.length} item
                      {requisition.items.length === 1 ? '' : 's'}
                      {requisition.createdByUser?.name
                        ? ` · raised by ${requisition.createdByUser.name}`
                        : ''}
                    </p>
                    {requisition.budgetLineItem && (
                      <p className="text-[11px] text-primary">
                        Taps {categoryLabel(requisition.budgetLineItem.category)} —{' '}
                        {requisition.budgetLineItem.description}
                      </p>
                    )}
                  </TableCell>
                  <TableCell className="text-right font-medium tabular-nums">
                    {formatMoney(requisition.totalEstimatedCost)}
                  </TableCell>
                  <TableCell>
                    <StatusBadge domain="requisition" value={requisition.status} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-muted-foreground">
          Recorded from approved requisitions:{' '}
          <span className="font-medium text-foreground">{formatMoney(requisitionTotal)}</span>
        </span>
        <span className="text-muted-foreground">
          Budget utilised:{' '}
          <span className="font-medium text-foreground">{formatMoney(utilized)}</span>
        </span>
      </div>

      {utilized > requisitionTotal + 0.005 && (
        <p className="text-[11px] text-muted-foreground">
          Budget utilised includes {formatMoney(utilized - requisitionTotal)} from legacy or
          non-requisition expenditure records.
        </p>
      )}

      {legacy.length > 0 && (
        <div className="space-y-1.5">
          <p className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            <Package className="h-3 w-3" />
            Legacy / other expenditure records
          </p>
          <div className="overflow-x-auto rounded-lg border border-border/50">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead>Date</TableHead>
                  <TableHead>Description</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {legacy.map((expenditure) => (
                  <TableRow key={expenditure.id}>
                    <TableCell className="text-xs">
                      {expenditure.expenditureDate
                        ? formatDate(expenditure.expenditureDate)
                        : '—'}
                    </TableCell>
                    <TableCell className="text-xs">{expenditure.description}</TableCell>
                    <TableCell className="text-xs">
                      {expenditure.category || '—'}
                    </TableCell>
                    <TableCell className="text-right text-xs font-medium tabular-nums">
                      {formatMoney(expenditure.amount)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}

      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => navigate('/procurement/requisitions')}
      >
        Open requisitions
        <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
      </Button>
    </div>
  );
}
