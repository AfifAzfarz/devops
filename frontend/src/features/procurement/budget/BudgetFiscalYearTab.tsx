import { useQuery } from '@tanstack/react-query';
import { CalendarRange, Eye } from 'lucide-react';
import { budgetApi } from '@/api/budget';
import { useReferenceData, toSelectOptions } from '@/hooks/useReferenceData';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ProgressBar } from '@/components/progress-bar';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/ui/status-badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

/**
 * Approved budgets grouped by fiscal year. Only post-approval statuses are
 * returned by the API, so a draft or a submitted request never appears here.
 */
export function BudgetFiscalYearTab({ onOpenBudget }: { onOpenBudget: (id: number) => void }) {
  const { data: divisionData } = useReferenceData('division');
  const divisions = toSelectOptions(divisionData);
  const divisionLabel = (value: string) =>
    divisions.find((division) => division.value === value)?.label ?? value;

  const { data, isLoading } = useQuery({
    queryKey: ['budget-fiscal-years'],
    queryFn: () => budgetApi.fiscalYears(),
  });

  const formatMoney = (value: number) =>
    new Intl.NumberFormat('en-MY', {
      style: 'currency',
      currency: 'MYR',
      minimumFractionDigits: 2,
    }).format(Number(value) || 0);

  if (isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (!data || data.length === 0) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center justify-center py-16 text-center">
          <CalendarRange className="mb-2 h-9 w-9 text-muted-foreground/50" />
          <p className="text-sm font-medium">No approved budgets yet</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Once a budget is approved it appears here, grouped by fiscal year.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {data.map((year) => (
        <Card key={year.fiscalYear}>
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <CalendarRange className="h-4 w-4 text-muted-foreground" />
                FY {year.fiscalYear}
                <Badge variant="secondary">
                  {year.budgetCount} budget{year.budgetCount === 1 ? '' : 's'}
                </Badge>
              </CardTitle>
              <p className="text-sm text-muted-foreground">
                Utilization{' '}
                <span className="font-semibold text-foreground">
                  {year.utilizationPercent.toFixed(1)}%
                </span>
              </p>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <div>
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                  Allocated
                </p>
                <p className="font-semibold tabular-nums">{formatMoney(year.totalAllocated)}</p>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                  Utilized
                </p>
                <p className="font-semibold tabular-nums">{formatMoney(year.totalUtilized)}</p>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                  Balance
                </p>
                <p className="font-semibold tabular-nums">{formatMoney(year.totalBalance)}</p>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                  Approved budgets
                </p>
                <ProgressBar
                  value={year.utilizationPercent}
                  tone="auto"
                  className="mt-1.5"
                />
              </div>
            </div>
          </CardHeader>

          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Budget</TableHead>
                  <TableHead>Scope</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Allocated</TableHead>
                  <TableHead className="text-right">Utilized</TableHead>
                  <TableHead className="text-right">Balance</TableHead>
                  <TableHead className="pr-4 text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {year.budgets.map((budget) => (
                  <TableRow key={budget.id}>
                    <TableCell className="pl-4 font-medium">{budget.description}</TableCell>
                    <TableCell>
                      {budget.internalProject ? (
                        <Badge variant="outline">Programme · {budget.internalProject.name}</Badge>
                      ) : (
                        <Badge variant="secondary">{divisionLabel(budget.division)}</Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      <StatusBadge domain="budget" value={budget.status} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatMoney(budget.allocated)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatMoney(budget.utilized)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatMoney(budget.balance)}
                    </TableCell>
                    <TableCell className="pr-4 text-right">
                      <Button size="sm" variant="ghost" onClick={() => onOpenBudget(budget.id)}>
                        <Eye className="mr-1.5 h-4 w-4" />
                        View
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
