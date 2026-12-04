import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DollarSign,
  Pencil,
  Plus,
  Trash2,
  Eye,
} from 'lucide-react';
import toast from '@/lib/toast';
import { budgetApi, budgetErrorMessage } from '@/api/budget';
import { useAuth } from '@/hooks/useAuth';
import { useReferenceData, toSelectOptions } from '@/hooks/useReferenceData';
import type { BudgetItem } from '@/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/ui/status-badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { PageHeader } from '@/components/layout/PageHeader';
import { Can } from '@/components/Can';
import { DataTable, type DataTableColumn } from '@/components/DataTable';
import { BudgetDetailSheet } from './budget/BudgetDetailSheet';
import { BudgetFiscalYearTab } from './budget/BudgetFiscalYearTab';
import { BudgetFormDialog } from './budget/BudgetFormDialog';
import { BudgetSummaryTab } from './budget/BudgetSummaryTab';

/** Statuses the requester may still change. Mirrors the server's rule. */
const EDITABLE = new Set(['draft', 'amendment_requested', 'request', 'active', 'closed']);
const DELETABLE = new Set(['draft', 'amendment_requested', 'rejected', 'request']);

function balanceClass(utilized: number, allocated: number) {
  const percent = allocated > 0 ? (utilized / allocated) * 100 : 0;
  if (percent >= 100) return 'text-red-600';
  if (percent >= 80) return 'text-orange-600';
  if (percent >= 60) return 'text-yellow-600';
  return 'text-green-600';
}

/**
 * Budget Control.
 *
 * Three views over one register:
 * - Budgets: the request list with fiscal-year/scope/category filters.
 * - Approvals: the `submitted` queue for holders of `budget.approve`.
 * - Fiscal years: approved budgets grouped by year.
 *
 * The create/edit form is a request form (scope + requested items); all
 * lifecycle actions live in the detail drawer, so nothing on this page can
 * bypass the approval gate.
 */
export function BudgetPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { can } = useAuth();
  const canApprove = can('budget.approve');

  const { data: categoryData } = useReferenceData('budget_category');
  const { data: statusData } = useReferenceData('status_budget');
  const { data: divisionData } = useReferenceData('division');
  const categories = toSelectOptions(categoryData);
  const statuses = toSelectOptions(statusData);
  const divisions = toSelectOptions(divisionData);

  const categoryLabel = (value: string) =>
    categories.find((category) => category.value === value)?.label ?? value;
  const divisionLabel = (value: string) =>
    divisions.find((division) => division.value === value)?.label ?? value;

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [divisionFilter, setDivisionFilter] = useState('all');
  const [scopeFilter, setScopeFilter] = useState('all');
  const [fiscalYearFilter, setFiscalYearFilter] = useState('all');
  const [page, setPage] = useState(1);

  const [searchParams, setSearchParams] = useSearchParams();
  const [detailId, setDetailId] = useState<number | null>(null);

  // Notifications deep-link to `?open=<id>` — open that budget immediately.
  useEffect(() => {
    const open = searchParams.get('open');
    if (!open) return;
    const numeric = Number(open);
    if (Number.isInteger(numeric) && numeric > 0) setDetailId(numeric);
    const next = new URLSearchParams(searchParams);
    next.delete('open');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);
  const [formOpen, setFormOpen] = useState(false);
  const [formItem, setFormItem] = useState<BudgetItem | null>(null);
  const [tab, setTab] = useState('summary');

  const params = useMemo(
    () => ({
      search: search || undefined,
      category: categoryFilter !== 'all' ? categoryFilter : undefined,
      status: statusFilter !== 'all' ? statusFilter : undefined,
      division: divisionFilter !== 'all' ? divisionFilter : undefined,
      scope: scopeFilter === 'all' ? undefined : (scopeFilter as 'division' | 'programme'),
      fiscalYear: fiscalYearFilter !== 'all' ? fiscalYearFilter : undefined,
      page,
      limit: 20,
    }),
    [search, categoryFilter, statusFilter, divisionFilter, scopeFilter, fiscalYearFilter, page]
  );

  const { data: listData, isLoading } = useQuery({
    queryKey: ['budget', params],
    queryFn: () => budgetApi.list(params),
  });

  // Years for the filter. Approved years come from the server; the current
  // window is included so a brand-new empty year is still selectable.
  const { data: fiscalYears } = useQuery({
    queryKey: ['budget-fiscal-years'],
    queryFn: () => budgetApi.fiscalYears(),
  });
  const yearOptions = useMemo(() => {
    const years = new Set<string>(
      (fiscalYears ?? [])
        .map((year) => year.fiscalYear)
        .filter((year) => year !== 'Unassigned')
    );
    const current = new Date().getFullYear();
    for (let offset = -4; offset <= 2; offset += 1) years.add(String(current + offset));
    return [...years].sort().reverse();
  }, [fiscalYears]);

  const deleteMutation = useMutation({
    mutationFn: (id: number) => budgetApi.remove(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['budget'] });
      queryClient.invalidateQueries({ queryKey: ['budget-summary'] });
      queryClient.invalidateQueries({ queryKey: ['budget-fiscal-years'] });
      queryClient.invalidateQueries({ queryKey: ['budget-options'] });
      toast.success('Budget request deleted');
    },
    onError: (error: any) =>
      toast.error(budgetErrorMessage(error, 'Could not delete the budget request')),
  });

  const items = listData?.data ?? [];
  const meta = listData?.meta;

  const formatCurrency = (amount: number, currency = 'MYR') =>
    new Intl.NumberFormat('en-MY', {
      style: 'currency',
      currency: currency || 'MYR',
      minimumFractionDigits: 2,
    }).format(Number(amount) || 0);

  const openCreate = () => {
    setFormItem(null);
    setFormOpen(true);
  };

  const openEdit = (item: BudgetItem) => {
    setDetailId(null);
    setFormItem(item);
    setFormOpen(true);
  };

  const columns: DataTableColumn<BudgetItem>[] = [
    {
      key: 'fiscalYear',
      header: 'Fiscal year',
      width: 'w-24',
      render: (item) => <span className="tabular-nums">{item.fiscalYear || '—'}</span>,
    },
    {
      key: 'scope',
      header: 'Scope',
      render: (item) =>
        item.internalProject ? (
          <Badge variant="outline" className="gap-1">
            Programme · {item.internalProject.name}
          </Badge>
        ) : (
          <Badge variant="secondary">{divisionLabel(item.division)}</Badge>
        ),
    },
    {
      key: 'description',
      header: 'Budget',
      className: 'font-medium',
      render: (item) => (
        <div>
          <p className="font-medium">{item.description}</p>
          <p className="text-[11px] text-muted-foreground">
            {item.lines?.length ?? 0} item{item.lines?.length === 1 ? '' : 's'}
          </p>
        </div>
      ),
    },
    {
      key: 'requestor',
      header: 'Requested by',
      accessor: (item) => item.requestedBy?.name ?? item.requestor,
    },
    {
      key: 'category',
      header: 'Categories',
      render: (item) => {
        const values = Array.from(
          new Set((item.lines ?? []).map((line) => line.category).filter(Boolean))
        );
        if (values.length === 0) values.push(item.category);
        return (
          <div className="flex flex-wrap gap-1">
            {values.slice(0, 2).map((value) => (
              <Badge key={value} variant="outline" className="text-[10px]">
                {categoryLabel(value)}
              </Badge>
            ))}
            {values.length > 2 && (
              <Badge variant="secondary" className="text-[10px]">
                +{values.length - 2}
              </Badge>
            )}
          </div>
        );
      },
    },
    {
      key: 'allocated',
      header: 'Allocated',
      align: 'right',
      render: (item) => (
        <span className="tabular-nums">{formatCurrency(item.allocatedBudget, item.currency)}</span>
      ),
    },
    {
      key: 'utilized',
      header: 'Utilized',
      align: 'right',
      className: 'tabular-nums',
      accessor: (item) => formatCurrency(item.utilizedBudget, item.currency),
    },
    {
      key: 'balance',
      header: 'Balance',
      align: 'right',
      render: (item) => (
        <span
          className={`font-medium tabular-nums ${balanceClass(
            Number(item.utilizedBudget),
            Number(item.allocatedBudget)
          )}`}
        >
          {formatCurrency(
            Number(item.allocatedBudget) - Number(item.utilizedBudget),
            item.currency
          )}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (item) => <StatusBadge domain="budget" value={item.status} />,
    },
    {
      key: 'actions',
      header: 'Actions',
      width: 'w-24',
      render: (item) => (
        <div className="flex gap-1" onClick={(event) => event.stopPropagation()}>
          <Button variant="ghost" size="sm" title="View" onClick={() => setDetailId(item.id)}>
            <Eye className="h-4 w-4" />
          </Button>
          <Can permission="budget.manage">
            {EDITABLE.has(item.status) && (
              <Button variant="ghost" size="sm" title="Edit" onClick={() => openEdit(item)}>
                <Pencil className="h-4 w-4" />
              </Button>
            )}
            {DELETABLE.has(item.status) && (
              <Button
                variant="ghost"
                size="sm"
                className="text-destructive"
                title="Delete"
                onClick={() => {
                  if (confirm(`Delete "${item.description}"?`)) deleteMutation.mutate(item.id);
                }}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
          </Can>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6 p-6">
      <PageHeader
        title="Budget Control"
        description="Request, review and track division and programme budgets by fiscal year."
      >
        <Can permission="budget.manage">
          <Button onClick={openCreate}>
            <Plus className="mr-2 h-4 w-4" />
            New budget request
          </Button>
        </Can>
      </PageHeader>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="flex h-auto w-full flex-wrap justify-start gap-1 p-1">
          <TabsTrigger value="summary">Summary</TabsTrigger>
          <TabsTrigger value="budgets">Budgets</TabsTrigger>
          <TabsTrigger value="fiscal-years">Fiscal years</TabsTrigger>
        </TabsList>

        <TabsContent value="summary" className="mt-4">
          <BudgetSummaryTab
            canApprove={canApprove}
            onNavigate={(next) => {
              // Budget approvals live in the consolidated inbox.
              if (next === 'approvals') navigate('/approvals');
              else setTab('budgets');
            }}
          />
        </TabsContent>

        <TabsContent value="budgets" className="mt-4 space-y-4">
          <DataTable
            columns={columns}
            data={items}
            loading={isLoading}
            loadingRows={5}
            onRowClick={(item) => setDetailId(item.id)}
            search={{
              value: search,
              onChange: (value) => {
                setSearch(value);
                setPage(1);
              },
              placeholder: 'Search budget requests…',
            }}
            filters={
              <>
                <Select
                  value={fiscalYearFilter}
                  onValueChange={(value) => {
                    setFiscalYearFilter(value);
                    setPage(1);
                  }}
                >
                  <SelectTrigger className="w-full sm:w-[150px]">
                    <SelectValue placeholder="All years" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All fiscal years</SelectItem>
                    {yearOptions.map((year) => (
                      <SelectItem key={year} value={year}>
                        FY {year}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <Select
                  value={scopeFilter}
                  onValueChange={(value) => {
                    setScopeFilter(value);
                    setPage(1);
                  }}
                >
                  <SelectTrigger className="w-full sm:w-[145px]">
                    <SelectValue placeholder="All scopes" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All scopes</SelectItem>
                    <SelectItem value="division">Division</SelectItem>
                    <SelectItem value="programme">Programme</SelectItem>
                  </SelectContent>
                </Select>

                <Select
                  value={categoryFilter}
                  onValueChange={(value) => {
                    setCategoryFilter(value);
                    setPage(1);
                  }}
                >
                  <SelectTrigger className="w-full sm:w-[160px]">
                    <SelectValue placeholder="All categories" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All categories</SelectItem>
                    {categories.map((category) => (
                      <SelectItem key={category.value} value={category.value}>
                        {category.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <Select
                  value={divisionFilter}
                  onValueChange={(value) => {
                    setDivisionFilter(value);
                    setPage(1);
                  }}
                >
                  <SelectTrigger className="w-full sm:w-[160px]">
                    <SelectValue placeholder="All divisions" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All divisions</SelectItem>
                    {divisions.map((division) => (
                      <SelectItem key={division.value} value={division.value}>
                        {division.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <Select
                  value={statusFilter}
                  onValueChange={(value) => {
                    setStatusFilter(value);
                    setPage(1);
                  }}
                >
                  <SelectTrigger className="w-full sm:w-[170px]">
                    <SelectValue placeholder="All statuses" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All statuses</SelectItem>
                    {statuses.map((status) => (
                      <SelectItem key={status.value} value={status.value}>
                        {status.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </>
            }
            pagination={
              meta
                ? {
                    page,
                    totalPages: meta.lastPage,
                    onPageChange: setPage,
                    totalItems: meta.total,
                    itemsPerPage: 20,
                  }
                : undefined
            }
            emptyIcon={DollarSign}
            emptyTitle="No budget requests"
            emptyDescription="Create a budget request for a division or an internal project/programme."
          />
        </TabsContent>

        <TabsContent value="fiscal-years" className="mt-4">
          <BudgetFiscalYearTab onOpenBudget={setDetailId} />
        </TabsContent>
      </Tabs>

      <BudgetDetailSheet
        budgetId={detailId}
        open={detailId !== null}
        onOpenChange={(open) => !open && setDetailId(null)}
        onEdit={openEdit}
      />

      {formOpen && (
        <BudgetFormDialog
          item={formItem}
          onClose={() => {
            setFormOpen(false);
            setFormItem(null);
          }}
        />
      )}
    </div>
  );
}
