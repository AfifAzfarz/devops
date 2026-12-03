import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock3,
  Gauge,
  Layers3,
  Lightbulb,
  Target,
  TrendingDown,
  TrendingUp,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { budgetApi } from '@/api/budget';
import { useReferenceData, toSelectOptions } from '@/hooks/useReferenceData';
import type {
  BudgetCategorySummary,
  BudgetScopeSummary,
} from '@/types';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { ProgressBar } from '@/components/progress-bar';
import { StatCard } from '@/components/stat-card';
import { ChartFrame, ChartTooltip, useChartAxis } from '@/components/charts/ChartFrame';
import { ChartEmpty, LegendSwatch } from '@/components/charts/chart-primitives';
import { useChartTheme } from '@/components/charts/chart-theme';

/**
 * Budget Summary.
 *
 * Descriptive layer: where the approved money is (categories, fiscal years,
 * division/programme mix) and how it is moving (utilisation, pipeline).
 * Prescriptive layer: spend pace against the fiscal calendar, category risk
 * bands, approval ageing and concrete next actions.
 *
 * Every number is derived from one summary request plus the fiscal-year
 * rollup, so the cards, charts and recommendations cannot disagree.
 */

type ScopeFilter = 'all' | 'division' | 'programme';
type SummaryTab = 'budgets' | 'approvals';

interface CategoryRow extends BudgetCategorySummary {
  label: string;
}

interface StatusBucket {
  key: string;
  label: string;
  count: number;
  allocated: number;
  utilized: number;
  color: string;
}

interface ScopeBucket extends BudgetScopeSummary {
  label: string;
  color: string;
}

type RiskTone = 'critical' | 'warning' | 'under' | 'healthy';

interface CategoryRisk extends CategoryRow {
  tone: RiskTone;
  toneLabel: string;
}

interface Insight {
  key: string;
  tone: 'critical' | 'warning' | 'info' | 'good';
  icon: LucideIcon;
  title: string;
  body: string;
  action?: { label: string; tab: SummaryTab };
}

interface Pace {
  year: number;
  elapsed: number;
  actual: number;
  delta: number;
  projected: number;
  state: 'ahead' | 'behind' | 'on-pace' | 'closed' | 'future';
}

function formatMoney(value: number, maxFractionDigits = 0): string {
  return new Intl.NumberFormat('en-MY', {
    style: 'currency',
    currency: 'MYR',
    maximumFractionDigits: maxFractionDigits,
  }).format(Number(value) || 0);
}

function compactMoney(value: number): string {
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (Math.abs(value) >= 1_000) return `${Math.round(value / 1_000)}K`;
  return String(Math.round(value));
}

function pct(value: number): string {
  return `${Math.round((Number(value) || 0) * 10) / 10}%`;
}

export function BudgetSummaryTab({
  onNavigate,
  canApprove,
}: {
  onNavigate: (tab: SummaryTab) => void;
  canApprove: boolean;
}) {
  const theme = useChartTheme();
  const axis = useChartAxis();
  const currentYear = new Date().getFullYear();

  const { data: categoryData } = useReferenceData('budget_category');
  const { data: divisionData } = useReferenceData('division');
  const categories = toSelectOptions(categoryData);
  const divisions = toSelectOptions(divisionData);
  const categoryLabel = (value: string) =>
    categories.find((category) => category.value === value)?.label ?? value;

  const [year, setYear] = useState(String(currentYear));
  const [compareYear, setCompareYear] = useState(String(currentYear - 1));
  const [scope, setScope] = useState<ScopeFilter>('all');
  const [division, setDivision] = useState('all');

  const changeYear = (next: string) => {
    setYear(next);
    if (next === compareYear) setCompareYear('none');
  };

  const { data: summary, isLoading } = useQuery({
    queryKey: ['budget-summary', year, scope, division],
    queryFn: () =>
      budgetApi.summary({
        fiscalYear: year === 'all' ? undefined : year,
        scope: scope === 'all' ? undefined : scope,
        division: division === 'all' ? undefined : division,
      }),
  });

  const { data: compareSummary } = useQuery({
    queryKey: ['budget-summary', compareYear, scope, division, 'compare'],
    queryFn: () =>
      budgetApi.summary({
        fiscalYear: compareYear,
        scope: scope === 'all' ? undefined : scope,
        division: division === 'all' ? undefined : division,
      }),
    enabled:
      year !== 'all' && compareYear !== 'none' && compareYear !== year,
  });

  const { data: fiscalYears = [] } = useQuery({
    queryKey: ['budget-fiscal-years'],
    queryFn: () => budgetApi.fiscalYears(),
  });

  const yearOptions = useMemo(() => {
    const years = new Set<string>();
    fiscalYears.forEach((entry) => {
      if (entry.fiscalYear !== 'Unassigned') years.add(entry.fiscalYear);
    });
    for (let offset = -4; offset <= 2; offset += 1) years.add(String(currentYear + offset));
    return [...years].sort().reverse();
  }, [fiscalYears, currentYear]);

  const categoryRows = useMemo<CategoryRow[]>(() => {
    return (summary?.categories ?? [])
      .filter((category) => category.allocated > 0 || category.utilized > 0)
      .map((category) => ({ ...category, label: categoryLabel(category.name) }))
      .sort((a, b) => b.allocated - a.allocated);
  }, [summary, categories]);

  const chartCategories = useMemo(() => {
    const top = categoryRows.slice(0, 8);
    if (categoryRows.length <= 8) return top;
    const rest = categoryRows.slice(8);
    const other = rest.reduce(
      (acc, row) => ({
        ...acc,
        allocated: acc.allocated + row.allocated,
        utilized: acc.utilized + row.utilized,
        balance: acc.balance + row.balance,
      }),
      { name: 'other', label: 'Other', allocated: 0, utilized: 0, balance: 0, utilizationPercent: 0 }
    );
    other.utilizationPercent =
      other.allocated > 0 ? (other.utilized / other.allocated) * 100 : 0;
    return [...top, other];
  }, [categoryRows]);

  const categoryDeltas = useMemo(() => {
    if (!compareSummary) return [];
    const names = new Set([
      ...categoryRows.map((category) => category.name),
      ...compareSummary.categories.map((category) => category.name),
    ]);
    return [...names]
      .map((name) => {
        const current = categoryRows.find((category) => category.name === name)?.allocated ?? 0;
        const previous =
          compareSummary.categories.find((category) => category.name === name)?.allocated ?? 0;
        return {
          name,
          label: categoryLabel(name),
          current,
          previous,
          delta: current - previous,
        };
      })
      .filter((row) => Math.abs(row.delta) >= 0.01)
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
      .slice(0, 8);
  }, [categoryRows, compareSummary, categories]);

  const statusBuckets = useMemo<StatusBucket[]>(() => {
    const groups: { key: string; label: string; statuses: string[]; color: string }[] = [
      { key: 'draft', label: 'Draft', statuses: ['draft'], color: theme.neutral },
      {
        key: 'submitted',
        label: 'Submitted',
        statuses: ['submitted', 'request'],
        color: theme.series[0],
      },
      {
        key: 'amendment',
        label: 'Amendment requested',
        statuses: ['amendment_requested'],
        color: theme.status.warning,
      },
      {
        key: 'approved',
        label: 'Approved / active',
        statuses: ['approved', 'active', 'closed'],
        color: theme.status.good,
      },
      {
        key: 'rejected',
        label: 'Rejected',
        statuses: ['rejected'],
        color: theme.status.critical,
      },
    ];

    return groups.map((group) => {
      const rows = (summary?.statuses ?? []).filter((entry) =>
        group.statuses.includes(entry.status)
      );
      return {
        ...group,
        count: rows.reduce((sum, row) => sum + row.count, 0),
        allocated: rows.reduce((sum, row) => sum + row.allocated, 0),
        utilized: rows.reduce((sum, row) => sum + row.utilized, 0),
      };
    });
  }, [summary, theme]);

  const scopeBuckets = useMemo<ScopeBucket[]>(() => {
    const find = (key: 'division' | 'programme'): BudgetScopeSummary =>
      summary?.scopes?.find((entry) => entry.scope === key) ?? {
        scope: key,
        count: 0,
        allocated: 0,
        utilized: 0,
      };
    return [
      { ...find('division'), label: 'Division', color: theme.series[0] },
      { ...find('programme'), label: 'Programme', color: theme.series[1] },
    ];
  }, [summary, theme]);

  const fiscalYearRows = useMemo(
    () =>
      [...(fiscalYears ?? [])]
        .filter((entry) => entry.fiscalYear !== 'Unassigned')
        .sort((a, b) => a.fiscalYear.localeCompare(b.fiscalYear))
        .map((entry) => ({
          label: `FY ${entry.fiscalYear}`,
          allocated: Number(entry.totalAllocated) || 0,
          utilized: Number(entry.totalUtilized) || 0,
          utilizationPercent: entry.utilizationPercent,
          budgetCount: entry.budgetCount,
        })),
    [fiscalYears]
  );

  const pace = useMemo<Pace | null>(() => {
    if (!summary || year === 'all') return null;
    const fiscalYear = Number(year);
    if (!Number.isFinite(fiscalYear)) return null;

    const start = new Date(fiscalYear, 0, 1).getTime();
    const end = new Date(fiscalYear + 1, 0, 1).getTime();
    const now = Date.now();
    const elapsed =
      fiscalYear < currentYear
        ? 100
        : fiscalYear > currentYear
          ? 0
          : Math.min(100, Math.max(0, ((now - start) / (end - start)) * 100));

    const actual = summary.utilizationPercent;
    const delta = actual - elapsed;
    const projected = elapsed > 0 ? actual / (elapsed / 100) : actual;

    return {
      year: fiscalYear,
      elapsed: Math.round(elapsed * 10) / 10,
      actual,
      delta: Math.round(delta * 10) / 10,
      projected: Math.round(Math.min(999, projected) * 10) / 10,
      state:
        fiscalYear < currentYear
          ? 'closed'
          : fiscalYear > currentYear
            ? 'future'
            : delta > 10
              ? 'ahead'
              : delta < -10
                ? 'behind'
                : 'on-pace',
    };
  }, [summary, year, currentYear]);

  const categoryRisks = useMemo<CategoryRisk[]>(() => {
    return categoryRows
      .filter((category) => category.allocated > 0)
      .map((category) => {
        const utilization = category.utilizationPercent;
        const tone: RiskTone =
          utilization >= 90
            ? 'critical'
            : utilization >= 80
              ? 'warning'
              : utilization <= 40
                ? 'under'
                : 'healthy';
        return {
          ...category,
          tone,
          toneLabel:
            tone === 'critical'
              ? 'Overrun risk'
              : tone === 'warning'
                ? 'Watch'
                : tone === 'under'
                  ? 'Under-utilised'
                  : 'On track',
        };
      })
      .sort((a, b) => b.utilizationPercent - a.utilizationPercent);
  }, [categoryRows]);

  const overrunCategories = categoryRisks.filter((category) => category.tone === 'critical');
  const idleCategories = categoryRisks.filter((category) => category.tone === 'under');
  const pending = summary?.pending ?? {
    count: 0,
    allocated: 0,
    oldestDays: 0,
    aging: [],
  };
  const amendmentRow = summary?.statuses?.find(
    (entry) => entry.status === 'amendment_requested'
  );
  const topCategory = categoryRows[0];
  const topCategoryShare =
    topCategory && summary && summary.totalAllocated > 0
      ? (topCategory.allocated / summary.totalAllocated) * 100
      : 0;

  const insights = useMemo<Insight[]>(() => {
    if (!summary) return [];
    const totalRequests = statusBuckets.reduce((sum, bucket) => sum + bucket.count, 0);
    if (totalRequests === 0) {
      return [
        {
          key: 'empty',
          tone: 'info',
          icon: Layers3,
          title: 'No budget requests in this slice',
          body: 'Create a budget request or change the fiscal-year, scope or division filter to see the summary.',
          action: { label: 'View budgets', tab: 'budgets' },
        },
      ];
    }
    const list: Insight[] = [];

    if (pace) {
      if (pace.state === 'ahead') {
        list.push({
          key: 'pace-ahead',
          tone: 'warning',
          icon: TrendingUp,
          title: `Spending is ${pct(Math.abs(pace.delta))} ahead of the fiscal-year pace`,
          body: `Actual utilisation is ${pct(pace.actual)} against ${pct(pace.elapsed)} of FY ${pace.year} elapsed. At the current pace, the allocation would be fully used before year end. Review high-utilisation categories before approving more spend.`,
          action: { label: 'Review budgets', tab: 'budgets' },
        });
      } else if (pace.state === 'behind') {
        list.push({
          key: 'pace-behind',
          tone: 'info',
          icon: TrendingDown,
          title: `Spending is ${pct(Math.abs(pace.delta))} behind the fiscal-year pace`,
          body: `Actual utilisation is ${pct(pace.actual)} against ${pct(pace.elapsed)} of FY ${pace.year} elapsed. Consider scheduling planned purchases or reallocating idle budget before the year closes.`,
          action: { label: 'Review budgets', tab: 'budgets' },
        });
      } else if (pace.state === 'closed') {
        list.push({
          key: 'pace-closed',
          tone: pace.actual >= 90 ? 'good' : 'info',
          icon: Target,
          title: `FY ${pace.year} closed at ${pct(pace.actual)} utilisation`,
          body:
            pace.actual >= 100
              ? 'The allocation was fully or over-used. Review the overrun categories when planning the next fiscal year.'
              : `${pct(100 - pace.actual)} of the allocation lapsed. Carry-forward or reallocation should be decided before the next request cycle.`,
          action: { label: 'View budgets', tab: 'budgets' },
        });
      } else if (pace.state === 'future') {
        list.push({
          key: 'pace-future',
          tone: 'info',
          icon: Clock3,
          title: `FY ${pace.year} has not started`,
          body: 'The pace comparison begins once the fiscal year opens.',
        });
      } else {
        list.push({
          key: 'pace-on-track',
          tone: 'good',
          icon: CheckCircle2,
          title: 'Spending is tracking the fiscal-year pace',
          body: `Actual utilisation is ${pct(pace.actual)} against ${pct(pace.elapsed)} of FY ${pace.year} elapsed.`,
        });
      }
    }

    if (overrunCategories.length > 0) {
      list.push({
        key: 'overrun',
        tone: 'critical',
        icon: AlertTriangle,
        title: `${overrunCategories.length} categor${overrunCategories.length === 1 ? 'y is' : 'ies are'} at overrun risk`,
        body: `${overrunCategories
          .slice(0, 3)
          .map((category) => `${category.label} (${pct(category.utilizationPercent)})`)
          .join(', ')}${overrunCategories.length > 3 ? ' and more' : ''}. Confirm commitments before approving additional spend.`,
        action: { label: 'Open budgets', tab: 'budgets' },
      });
    }

    if (idleCategories.length > 0) {
      const idleRemaining = idleCategories.reduce(
        (sum, category) => sum + Math.max(0, category.balance),
        0
      );
      list.push({
        key: 'idle',
        tone: 'warning',
        icon: Lightbulb,
        title: 'Reallocation opportunity',
        body: `${idleCategories
          .slice(0, 3)
          .map((category) => category.label)
          .join(', ')} ${idleCategories.length === 1 ? 'is' : 'are'} below 40% utilisation, with ${formatMoney(idleRemaining)} still available. If the demand has moved, reallocate before the next approval round.`,
        action: { label: 'Review allocations', tab: 'budgets' },
      });
    }

    if (pending && pending.count > 0) {
      list.push({
        key: 'pending',
        tone: 'warning',
        icon: Clock3,
        title: `${pending.count} request${pending.count === 1 ? '' : 's'} awaiting approval`,
        body: `${formatMoney(pending.allocated)} is held in submitted requests; the oldest is ${pending.oldestDays} day${pending.oldestDays === 1 ? '' : 's'} old. Clear the queue to release approved budgets on time.`,
        action: canApprove
          ? { label: 'Review approvals', tab: 'approvals' }
          : { label: 'View requests', tab: 'budgets' },
      });
    }

    if (amendmentRow && amendmentRow.count > 0) {
      list.push({
        key: 'amendment',
        tone: 'info',
        icon: Lightbulb,
        title: `${amendmentRow.count} budget${amendmentRow.count === 1 ? '' : 's'} returned for amendment`,
        body: 'These requests are editable by their requester. Follow up so they can be resubmitted before the approval queue stalls.',
        action: { label: 'View requests', tab: 'budgets' },
      });
    }

    if (topCategory && topCategoryShare > 50) {
      list.push({
        key: 'concentration',
        tone: 'info',
        icon: Layers3,
        title: 'Allocation is concentrated in one category',
        body: `${topCategory.label} accounts for ${pct(topCategoryShare)} of the approved allocation. If this is intended, no action is needed; otherwise split the allocation to reduce single-category risk.`,
        action: { label: 'View allocation', tab: 'budgets' },
      });
    }

    if (list.length === 0) {
      list.push({
        key: 'healthy',
        tone: 'good',
        icon: CheckCircle2,
        title: 'No immediate budget risks detected',
        body: 'Utilisation, category health and the approval queue are all within expected ranges for this slice.',
      });
    }

    return list;
  }, [
    summary,
    statusBuckets,
    pace,
    overrunCategories,
    idleCategories,
    pending,
    amendmentRow,
    topCategory,
    topCategoryShare,
    canApprove,
  ]);

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[1, 2, 3, 4].map((card) => (
            <Skeleton key={card} className="h-28 w-full" />
          ))}
        </div>
        <div className="grid gap-6 lg:grid-cols-5">
          <Skeleton className="h-64 lg:col-span-3" />
          <Skeleton className="h-64 lg:col-span-2" />
        </div>
        <div className="grid gap-6 lg:grid-cols-2">
          <Skeleton className="h-72 w-full" />
          <Skeleton className="h-72 w-full" />
        </div>
      </div>
    );
  }

  if (!summary) {
    return <ChartEmpty height={260} message="Could not load the budget summary." />;
  }

  const pendingAction = canApprove ? 'approvals' : 'budgets';
  const comparisonReady =
    year !== 'all' && compareYear !== 'none' && compareYear !== year && !!compareSummary;

  return (
    <div className="space-y-6">
      {/* Header + filters */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Budget summary</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Descriptive trends and prescriptive actions for the approved budget, the
            approval pipeline and the fiscal-year pace.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={year} onValueChange={changeYear}>
            <SelectTrigger className="w-[150px]">
              <SelectValue placeholder="Fiscal year" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All fiscal years</SelectItem>
              {yearOptions.map((option) => (
                <SelectItem key={option} value={option}>
                  FY {option}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={compareYear}
            onValueChange={setCompareYear}
            disabled={year === 'all'}
          >
            <SelectTrigger className="w-[170px]">
              <SelectValue placeholder="Compare with" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">No comparison</SelectItem>
              {yearOptions
                .filter((option) => option !== year)
                .map((option) => (
                  <SelectItem key={option} value={option}>
                    Compare with FY {option}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>

          <Select value={scope} onValueChange={(value) => setScope(value as ScopeFilter)}>
            <SelectTrigger className="w-[145px]">
              <SelectValue placeholder="Scope" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All scopes</SelectItem>
              <SelectItem value="division">Division</SelectItem>
              <SelectItem value="programme">Programme</SelectItem>
            </SelectContent>
          </Select>

          <Select value={division} onValueChange={setDivision}>
            <SelectTrigger className="w-[170px]">
              <SelectValue placeholder="Division" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All divisions</SelectItem>
              {divisions.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* KPI strip — same anatomy as the project overview */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Approved budgets"
          value={summary.budgetCount ?? 0}
          caption={`${categoryRows.length} categor${categoryRows.length === 1 ? 'y' : 'ies'}`}
          icon={Layers3}
          iconClassName="text-muted-foreground"
        />
        <StatCard
          label="Pending approvals"
          value={formatMoney(pending.allocated)}
          caption={`${pending.count} request${pending.count === 1 ? '' : 's'}${pending.count > 0 ? ` · oldest ${pending.oldestDays}d` : ''}`}
          icon={Clock3}
          iconClassName={pending.count > 0 ? 'text-amber-500' : 'text-muted-foreground'}
          valueClassName={pending.count > 0 ? 'text-amber-600 dark:text-amber-400' : undefined}
        />
        <StatCard
          label="Overrun-risk categories"
          value={overrunCategories.length}
          caption={
            overrunCategories.length > 0
              ? overrunCategories
                  .slice(0, 2)
                  .map((category) => category.label)
                  .join(', ')
              : 'None above 90% utilisation'
          }
          icon={AlertTriangle}
          iconClassName={
            overrunCategories.length > 0 ? 'text-destructive' : 'text-muted-foreground'
          }
          valueClassName={overrunCategories.length > 0 ? 'text-destructive' : undefined}
        />
        <StatCard
          label="Fiscal-year utilisation"
          value={pct(summary.utilizationPercent)}
          caption={
            pace && pace.state !== 'future'
              ? pace.state === 'closed'
                ? 'FY closed'
                : `${pace.delta >= 0 ? 'Ahead' : 'Behind'} ${pct(Math.abs(pace.delta))} vs pace`
              : year === 'all'
                ? 'Pick a fiscal year to compare pace'
                : 'Not started'
          }
          icon={Gauge}
          iconClassName="text-muted-foreground"
          valueClassName={
            pace && pace.state === 'ahead'
              ? 'text-amber-600 dark:text-amber-400'
              : undefined
          }
        />
      </div>

      {/* Standardised financial summary + approval pipeline */}
      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardContent className="pt-6">
            <div className="mb-4 flex items-center justify-between">
              <p className="flex items-center gap-2 text-sm font-semibold">
                <Wallet className="h-4 w-4 text-muted-foreground" />
                Financial summary
              </p>
              <span className="text-xs text-muted-foreground tabular-nums">
                {pct(summary.utilizationPercent)} utilised
              </span>
            </div>

            <p className="text-2xl font-bold tabular-nums">
              {formatMoney(summary.totalAllocated)}
            </p>
            <p className="mb-4 text-xs text-muted-foreground">allocated budget</p>

            <ProgressBar value={summary.utilizationPercent} tone="auto" />

            <div className="mt-5 grid grid-cols-2 gap-3">
              <MoneyTile label="Utilised" value={formatMoney(summary.totalUtilized)} />
              <MoneyTile
                label="Remaining"
                value={formatMoney(summary.totalBalance)}
                valueClassName={
                  summary.totalBalance < 0
                    ? 'text-destructive'
                    : 'text-emerald-600 dark:text-emerald-400'
                }
              />
              <MoneyTile
                label="Approved budgets"
                value={String(summary.budgetCount ?? 0)}
                hint="post-approval only"
              />
              <MoneyTile
                label="Pending approvals"
                value={`${pending.count} · ${formatMoney(pending.allocated)}`}
                hint={pending.count > 0 ? `oldest ${pending.oldestDays}d` : 'queue clear'}
                valueClassName={pending.count > 0 ? 'text-amber-600 dark:text-amber-400' : undefined}
              />
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border/60 pt-3 text-xs">
              <Button size="sm" variant="outline" onClick={() => onNavigate('budgets')}>
                View budgets
                <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
              </Button>
              {canApprove && (
                <Button size="sm" onClick={() => onNavigate('approvals')}>
                  Review approvals
                  <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Approval pipeline</CardTitle>
            <p className="text-xs text-muted-foreground">
              Every request in this slice, by lifecycle state.
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            <SegmentedBar segments={statusBuckets} total={statusBuckets.reduce((sum, bucket) => sum + bucket.count, 0)} />

            <div className="space-y-2">
              {statusBuckets.map((bucket) => (
                <div key={bucket.key} className="flex items-center gap-2 text-xs">
                  <span
                    className="h-2 w-2 shrink-0 rounded-[2px]"
                    style={{ backgroundColor: bucket.color }}
                    aria-hidden
                  />
                  <span className="text-muted-foreground">{bucket.label}</span>
                  <span className="ml-auto font-medium tabular-nums">{bucket.count}</span>
                  <span className="w-24 text-right tabular-nums text-muted-foreground">
                    {formatMoney(bucket.allocated)}
                  </span>
                </div>
              ))}
            </div>

            <div className="border-t border-border/60 pt-3">
              <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                Scope mix (approved)
              </p>
              <SegmentedBar
                segments={scopeBuckets.map((bucket) => ({
                  key: bucket.scope,
                  label: bucket.label,
                  count: bucket.count,
                  allocated: bucket.allocated,
                  utilized: bucket.utilized,
                  color: bucket.color,
                }))}
                total={scopeBuckets.reduce((sum, bucket) => sum + bucket.count, 0)}
              />
              <div className="mt-2 flex flex-wrap items-center gap-3">
                {scopeBuckets.map((bucket) => (
                  <LegendSwatch
                    key={bucket.scope}
                    color={bucket.color}
                    label={`${bucket.label} (${bucket.count})`}
                    value={formatMoney(bucket.allocated)}
                  />
                ))}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Year comparison */}
      {comparisonReady && compareSummary && (
        <div className="grid gap-6 lg:grid-cols-5">
          <Card className="lg:col-span-2">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">
                FY {year} vs FY {compareYear}
              </CardTitle>
              <p className="text-xs text-muted-foreground">
                Movement for the same scope and division.
              </p>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-[1fr_auto_auto_auto] gap-3 border-b border-border/60 pb-2 text-[10px] uppercase tracking-wide text-muted-foreground">
                <span />
                <span className="text-right">FY {compareYear}</span>
                <span className="text-right">FY {year}</span>
                <span className="w-24 text-right">Change</span>
              </div>
              <ComparisonRow
                label="Allocated"
                format="money"
                previous={compareSummary.totalAllocated}
                current={summary.totalAllocated}
              />
              <ComparisonRow
                label="Utilised"
                format="money"
                previous={compareSummary.totalUtilized}
                current={summary.totalUtilized}
              />
              <ComparisonRow
                label="Remaining"
                format="money"
                previous={compareSummary.totalBalance}
                current={summary.totalBalance}
              />
              <ComparisonRow
                label="Utilisation"
                format="percent"
                previous={compareSummary.utilizationPercent}
                current={summary.utilizationPercent}
              />
              <ComparisonRow
                label="Approved budgets"
                format="count"
                previous={compareSummary.budgetCount ?? 0}
                current={summary.budgetCount ?? 0}
              />
              <ComparisonRow
                label="Pending approvals"
                format="count"
                previous={compareSummary.pending?.count ?? 0}
                current={pending.count}
              />
            </CardContent>
          </Card>

          <Card className="lg:col-span-3">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Category allocation change</CardTitle>
              <p className="text-xs text-muted-foreground">
                FY {year} minus FY {compareYear}, by category. Bars left of the line are
                reductions.
              </p>
            </CardHeader>
            <CardContent>
              {categoryDeltas.length === 0 ? (
                <ChartEmpty
                  height={220}
                  message="No category allocation change between these fiscal years."
                />
              ) : (
                <>
                  <ChartFrame height={Math.max(190, categoryDeltas.length * 40 + 30)}>
                    <BarChart
                      data={categoryDeltas}
                      layout="vertical"
                      margin={{ top: 4, right: 16, bottom: 4, left: 8 }}
                      barCategoryGap={12}
                    >
                      <CartesianGrid horizontal={false} stroke={axis.grid} />
                      <XAxis
                        type="number"
                        tick={axis.tick}
                        axisLine={{ stroke: axis.axis }}
                        tickLine={false}
                        tickFormatter={(value: number) => compactMoney(value)}
                      />
                      <YAxis
                        type="category"
                        dataKey="label"
                        width={134}
                        tick={axis.tick}
                        axisLine={false}
                        tickLine={false}
                      />
                      <ReferenceLine x={0} stroke={axis.axis} />
                      <Tooltip
                        content={<ChartTooltip money />}
                        cursor={{ fill: axis.grid, opacity: 0.35 }}
                      />
                      <Bar
                        dataKey="delta"
                        name="Allocation change"
                        radius={[3, 3, 3, 3]}
                        maxBarSize={12}
                      >
                        {categoryDeltas.map((row) => (
                          <Cell
                            key={row.name}
                            fill={
                              row.delta >= 0 ? theme.series[0] : theme.status.critical
                            }
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ChartFrame>
                  <div className="mt-2 flex flex-wrap items-center gap-4">
                    <LegendSwatch color={theme.series[0]} label="Increase" />
                    <LegendSwatch color={theme.status.critical} label="Decrease" />
                    <span className="ml-auto text-xs text-muted-foreground">
                      Top {categoryDeltas.length} mover{categoryDeltas.length === 1 ? '' : 's'}
                    </span>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Descriptive charts */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Allocation vs utilisation by category</CardTitle>
            <p className="text-xs text-muted-foreground">
              Where the approved budget sits, and how much has been spent.
            </p>
          </CardHeader>
          <CardContent>
            {chartCategories.length === 0 ? (
              <ChartEmpty height={220} message="No approved budget categories yet." />
            ) : (
              <>
                <ChartFrame height={Math.max(190, chartCategories.length * 42 + 30)}>
                  <BarChart
                    data={chartCategories}
                    layout="vertical"
                    margin={{ top: 4, right: 16, bottom: 4, left: 8 }}
                    barGap={2}
                    barCategoryGap={12}
                  >
                    <CartesianGrid horizontal={false} stroke={axis.grid} />
                    <XAxis
                      type="number"
                      tick={axis.tick}
                      axisLine={{ stroke: axis.axis }}
                      tickLine={false}
                      tickFormatter={(value: number) => compactMoney(value)}
                    />
                    <YAxis
                      type="category"
                      dataKey="label"
                      width={134}
                      tick={axis.tick}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      content={<ChartTooltip money />}
                      cursor={{ fill: axis.grid, opacity: 0.35 }}
                    />
                    <Bar
                      dataKey="allocated"
                      name="Allocated"
                      fill={theme.series[0]}
                      radius={[0, 3, 3, 0]}
                      maxBarSize={10}
                    />
                    <Bar
                      dataKey="utilized"
                      name="Utilised"
                      fill={theme.series[1]}
                      radius={[0, 3, 3, 0]}
                      maxBarSize={10}
                    />
                  </BarChart>
                </ChartFrame>
                <div className="mt-2 flex flex-wrap items-center gap-4">
                  <LegendSwatch color={theme.series[0]} label="Allocated" />
                  <LegendSwatch color={theme.series[1]} label="Utilised" />
                  <span className="ml-auto text-xs text-muted-foreground">
                    {pct(summary.utilizationPercent)} overall
                  </span>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Approved budgets by fiscal year</CardTitle>
            <p className="text-xs text-muted-foreground">
              Allocated against utilised for approved, active and closed budgets.
            </p>
          </CardHeader>
          <CardContent>
            {fiscalYearRows.length === 0 ? (
              <ChartEmpty height={220} message="No approved budgets across fiscal years yet." />
            ) : (
              <>
                <ChartFrame height={240}>
                  <BarChart
                    data={fiscalYearRows}
                    margin={{ top: 4, right: 8, bottom: 4, left: 0 }}
                    barGap={2}
                    barCategoryGap={18}
                  >
                    <CartesianGrid vertical={false} stroke={axis.grid} />
                    <XAxis
                      dataKey="label"
                      tick={axis.tick}
                      axisLine={{ stroke: axis.axis }}
                      tickLine={false}
                    />
                    <YAxis
                      tick={axis.tick}
                      axisLine={false}
                      tickLine={false}
                      width={48}
                      tickFormatter={(value: number) => compactMoney(value)}
                    />
                    <Tooltip
                      content={<ChartTooltip money />}
                      cursor={{ fill: axis.grid, opacity: 0.35 }}
                    />
                    <Bar
                      dataKey="allocated"
                      name="Allocated"
                      fill={theme.series[0]}
                      radius={[3, 3, 0, 0]}
                      maxBarSize={18}
                    />
                    <Bar
                      dataKey="utilized"
                      name="Utilised"
                      fill={theme.series[1]}
                      radius={[3, 3, 0, 0]}
                      maxBarSize={18}
                    />
                  </BarChart>
                </ChartFrame>
                <div className="mt-2 flex flex-wrap items-center gap-4">
                  <LegendSwatch color={theme.series[0]} label="Allocated" />
                  <LegendSwatch color={theme.series[1]} label="Utilised" />
                  <span className="ml-auto text-xs text-muted-foreground">
                    {fiscalYearRows.length} fiscal year{fiscalYearRows.length === 1 ? '' : 's'}
                  </span>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Prescriptive row: pace + pending ageing */}
      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Gauge className="h-4 w-4 text-muted-foreground" />
              Fiscal-year spend pace
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              Actual utilisation against the elapsed share of the fiscal year.
            </p>
          </CardHeader>
          <CardContent>
            {year === 'all' ? (
              <ChartEmpty height={170} message="Choose a fiscal year to compare spend against pace." />
            ) : !pace ? (
              <ChartEmpty height={170} message="Pace is unavailable for this period." />
            ) : pace.state === 'future' ? (
              <ChartEmpty height={170} message={`FY ${pace.year} has not started.`} />
            ) : (
              <div className="space-y-4">
                <div className="flex items-end justify-between gap-3">
                  <div>
                    <p className="text-2xl font-bold tabular-nums">{pct(pace.actual)}</p>
                    <p className="text-xs text-muted-foreground">actual utilisation</p>
                  </div>
                  <span
                    className={`inline-flex items-center rounded-md px-2.5 py-0.5 text-xs font-semibold ${
                      pace.state === 'ahead'
                        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                        : pace.state === 'behind'
                          ? 'bg-blue-500/15 text-blue-700 dark:text-blue-400'
                          : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {pace.state === 'closed'
                      ? 'FY closed'
                      : pace.state === 'ahead'
                        ? `Ahead ${pct(Math.abs(pace.delta))}`
                        : pace.state === 'behind'
                          ? `Behind ${pct(Math.abs(pace.delta))}`
                          : 'On pace'}
                  </span>
                </div>

                <PaceMeter
                  actual={pace.actual}
                  expected={pace.elapsed}
                  color={
                    pace.actual > 100
                      ? theme.status.critical
                      : pace.state === 'behind'
                        ? theme.series[1]
                        : theme.series[0]
                  }
                />

                <div className="grid grid-cols-2 gap-3">
                  <MoneyTile label="Allocated" value={formatMoney(summary.totalAllocated)} />
                  <MoneyTile label="Utilised" value={formatMoney(summary.totalUtilized)} />
                </div>

                <p className="rounded-md border border-border/60 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                  {pace.state === 'closed'
                    ? `FY ${pace.year} finished at ${pct(pace.actual)} utilisation.`
                    : pace.state === 'ahead'
                      ? `At the current linear pace, utilisation could reach ${pct(pace.projected)} by year end. Review commitments before approving more spend.`
                      : pace.state === 'behind'
                        ? `At the current linear pace, utilisation could reach ${pct(pace.projected)} by year end. Consider reallocating idle budget or scheduling planned purchases.`
                        : `At the current linear pace, utilisation is projected at ${pct(pace.projected)} by year end.`}
                </p>
                <p className="text-[10px] text-muted-foreground">
                  Pace assumes a January–December fiscal year; projection is linear, not a
                  forecast.
                </p>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-3">
          <CardHeader className="pb-2">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Clock3 className="h-4 w-4 text-muted-foreground" />
                  Pending approvals by age
                </CardTitle>
                <p className="text-xs text-muted-foreground">
                  {pending.count === 0
                    ? 'No requests waiting for a decision.'
                    : `${pending.count} request${pending.count === 1 ? '' : 's'} · ${formatMoney(pending.allocated)} held · oldest ${pending.oldestDays} day${pending.oldestDays === 1 ? '' : 's'}`}
                </p>
              </div>
              {pending.count > 0 && (
                <Button size="sm" variant="outline" onClick={() => onNavigate(pendingAction)}>
                  {canApprove ? 'Review approvals' : 'View requests'}
                  <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent>
            {pending.count === 0 ? (
              <ChartEmpty height={190} message="The approval queue is clear." />
            ) : (
              <>
                <ChartFrame height={190}>
                  <BarChart
                    data={pending.aging}
                    layout="vertical"
                    margin={{ top: 4, right: 24, bottom: 4, left: 8 }}
                    barCategoryGap={14}
                  >
                    <CartesianGrid horizontal={false} stroke={axis.grid} />
                    <XAxis
                      type="number"
                      allowDecimals={false}
                      tick={axis.tick}
                      axisLine={{ stroke: axis.axis }}
                      tickLine={false}
                    />
                    <YAxis
                      type="category"
                      dataKey="bucket"
                      width={82}
                      tick={axis.tick}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      content={<ChartTooltip unit=" requests" />}
                      cursor={{ fill: axis.grid, opacity: 0.35 }}
                    />
                    <Bar dataKey="count" name="Requests" radius={[0, 3, 3, 0]} maxBarSize={14}>
                      {pending.aging.map((bucket, index) => (
                        <Cell
                          key={bucket.bucket}
                          fill={
                            index === pending.aging.length - 1
                              ? theme.status.critical
                              : theme.status.warning
                          }
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ChartFrame>
                <div className="mt-2 flex flex-wrap items-center gap-4">
                  <LegendSwatch color={theme.status.warning} label="Under 31 days" />
                  <LegendSwatch color={theme.status.critical} label="31+ days" />
                  <span className="ml-auto text-xs text-muted-foreground tabular-nums">
                    {formatMoney(pending.allocated)} pending
                  </span>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Category health + recommended actions */}
      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Target className="h-4 w-4 text-muted-foreground" />
              Category health
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              Utilisation against each category allocation, with risk bands.
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            {categoryRisks.length === 0 ? (
              <ChartEmpty height={190} message="No category allocations to assess yet." />
            ) : (
              categoryRisks.slice(0, 8).map((category) => (
                <CategoryHealthRow key={category.name} category={category} />
              ))
            )}
            {categoryRisks.length > 8 && (
              <p className="text-[11px] text-muted-foreground">
                Showing the 8 highest-utilisation categories of {categoryRisks.length}.
              </p>
            )}
            {(() => {
              const unattributed = summary.categories.find(
                (category) => category.name === 'Unattributed'
              );
              return unattributed && unattributed.utilized > 0 ? (
                <p className="rounded-md border border-border/60 bg-muted/30 px-3 py-2 text-[11px] text-muted-foreground">
                  {formatMoney(unattributed.utilized)} is utilised without a category
                  allocation (requisition/PO spend). Tag expenditures to improve this
                  breakdown.
                </p>
              ) : null;
            })()}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Lightbulb className="h-4 w-4 text-muted-foreground" />
              Recommended actions
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              Derived from allocation, utilisation and the approval queue.
            </p>
          </CardHeader>
          <CardContent className="space-y-3">
            {insights.map((insight) => (
              <InsightRow
                key={insight.key}
                insight={insight}
                onAction={() => insight.action && onNavigate(insight.action.tab)}
              />
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

// ── Shared pieces ────────────────────────────────────────────────────────────

function MoneyTile({
  label,
  value,
  hint,
  valueClassName,
}: {
  label: string;
  value: string;
  hint?: string;
  valueClassName?: string;
}) {
  return (
    <div className="rounded-lg border border-border/60 bg-muted/30 px-3 py-2">
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className={`text-sm font-semibold tabular-nums ${valueClassName ?? ''}`}>{value}</p>
      {hint && <p className="mt-0.5 text-[10px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function ComparisonRow({
  label,
  previous,
  current,
  format,
}: {
  label: string;
  previous: number;
  current: number;
  format: 'money' | 'percent' | 'count';
}) {
  const delta = current - previous;
  const render = (value: number) =>
    format === 'money' ? formatMoney(value) : format === 'percent' ? pct(value) : String(value);
  const deltaLabel =
    delta === 0
      ? format === 'percent'
        ? '0 pts'
        : format === 'money'
          ? formatMoney(0)
          : '0'
      : `${delta > 0 ? '+' : ''}${
          format === 'percent'
            ? `${Math.round(delta * 10) / 10} pts`
            : format === 'money'
              ? formatMoney(delta)
              : delta
        }`;
  const deltaClass =
    delta > 0
      ? 'text-blue-600 dark:text-blue-400'
      : delta < 0
        ? 'text-destructive'
        : 'text-muted-foreground';

  return (
    <div className="grid grid-cols-[1fr_auto_auto_auto] items-center gap-3 border-b border-border/50 py-2 text-xs last:border-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right tabular-nums text-muted-foreground">{render(previous)}</span>
      <span className="text-right font-medium tabular-nums">{render(current)}</span>
      <span className={`w-24 text-right font-medium tabular-nums ${deltaClass}`}>
        {deltaLabel}
      </span>
    </div>
  );
}

function SegmentedBar({
  segments,
  total,
}: {
  segments: { key?: string; label: string; count: number; allocated: number; color: string }[];
  total: number;
}) {
  if (total <= 0) {
    return <div className="h-9 w-full rounded-lg bg-muted" aria-hidden />;
  }
  return (
    <div className="flex h-9 w-full gap-0.5 overflow-hidden rounded-lg bg-muted p-0.5">
      {segments
        .filter((segment) => segment.count > 0)
        .map((segment, index) => {
          const share = (segment.count / total) * 100;
          return (
            <div
              key={segment.key ?? segment.label ?? index}
              className="h-full rounded-[5px]"
              style={{ width: `${share}%`, backgroundColor: segment.color }}
              title={`${segment.label}: ${segment.count} · ${formatMoney(segment.allocated)}`}
            />
          );
        })}
    </div>
  );
}

function PaceMeter({
  actual,
  expected,
  color,
}: {
  actual: number;
  expected: number;
  color: string;
}) {
  const actualWidth = Math.min(100, Math.max(0, actual));
  const expectedLeft = Math.min(100, Math.max(0, expected));
  return (
    <div className="space-y-2">
      <div className="relative h-4 w-full rounded-full bg-muted">
        <div
          className="absolute inset-y-0 left-0 rounded-full"
          style={{ width: `${actualWidth}%`, backgroundColor: color }}
        />
        <div
          className="absolute -inset-y-1 w-0.5 rounded-full bg-foreground"
          style={{ left: `${expectedLeft}%` }}
          title={`Fiscal-year pace: ${pct(expected)}`}
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-2 w-2 rounded-[2px]"
            style={{ backgroundColor: color }}
            aria-hidden
          />
          Actual {pct(actual)}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-0.5 rounded-full bg-foreground" aria-hidden />
          Fiscal-year pace {pct(expected)}
        </span>
      </div>
    </div>
  );
}

const RISK_STYLES: Record<
  RiskTone,
  { label: string; className: string; bar: string }
> = {
  critical: {
    label: 'Overrun risk',
    className: 'text-destructive',
    bar: 'bg-red-500',
  },
  warning: {
    label: 'Watch',
    className: 'text-amber-600 dark:text-amber-400',
    bar: 'bg-amber-500',
  },
  under: {
    label: 'Under-utilised',
    className: 'text-blue-600 dark:text-blue-400',
    bar: 'bg-blue-500',
  },
  healthy: {
    label: 'On track',
    className: 'text-emerald-600 dark:text-emerald-400',
    bar: 'bg-emerald-500',
  },
};

function CategoryHealthRow({ category }: { category: CategoryRisk }) {
  const tone = RISK_STYLES[category.tone];
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-medium">{category.label}</span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {formatMoney(category.utilized)} / {formatMoney(category.allocated)} ·{' '}
          {pct(category.utilizationPercent)}
        </span>
      </div>
      <ProgressBar
        value={Math.min(100, category.utilizationPercent)}
        tone={tone.bar}
        className="mt-1.5"
      />
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className={`font-medium ${tone.className}`}>{category.toneLabel}</span>
        <span className="text-muted-foreground tabular-nums">
          {formatMoney(category.balance)} remaining
        </span>
      </div>
    </div>
  );
}

const INSIGHT_TONES: Record<
  Insight['tone'],
  { className: string; iconClassName: string }
> = {
  critical: {
    className: 'border-destructive/30 bg-destructive/5',
    iconClassName: 'bg-destructive/15 text-destructive',
  },
  warning: {
    className: 'border-amber-500/30 bg-amber-500/5',
    iconClassName: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
  },
  info: {
    className: 'border-blue-500/30 bg-blue-500/5',
    iconClassName: 'bg-blue-500/15 text-blue-600 dark:text-blue-400',
  },
  good: {
    className: 'border-emerald-500/30 bg-emerald-500/5',
    iconClassName: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
  },
};

function InsightRow({
  insight,
  onAction,
}: {
  insight: Insight;
  onAction: () => void;
}) {
  const tone = INSIGHT_TONES[insight.tone];
  const Icon = insight.icon;
  return (
    <div className={`flex items-start gap-3 rounded-lg border p-3 ${tone.className}`}>
      <span
        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${tone.iconClassName}`}
      >
        <Icon className="h-3.5 w-3.5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{insight.title}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{insight.body}</p>
        {insight.action && (
          <button
            type="button"
            onClick={onAction}
            className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
          >
            {insight.action.label}
            <ArrowRight className="h-3 w-3" />
          </button>
        )}
      </div>
    </div>
  );
}
