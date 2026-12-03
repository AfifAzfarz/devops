import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import toast from '@/lib/toast';
import apiClient from '@/api/client';
import { budgetApi, budgetErrorMessage } from '@/api/budget';
import { useAuth } from '@/hooks/useAuth';
import { useReferenceData, toSelectOptions } from '@/hooks/useReferenceData';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { FormDialog } from '@/components/ui/form-dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { BudgetForm, BudgetItem, BudgetLineInput, BudgetScope } from '@/types';
import { BudgetLineEditor, emptyBudgetLine } from './BudgetLineEditor';

interface InternalProjectOption {
  id: number;
  name: string;
  status?: string;
}

function initialLines(item?: BudgetItem | null): BudgetLineInput[] {
  const saved = item?.lines ?? [];
  if (saved.length > 0) {
    return saved.map((line) => ({
      id: line.id > 0 ? line.id : undefined,
      description: line.description,
      category: line.category,
      // Budget lines are category allocations: collapse any legacy qty into a
      // single lump-sum amount.
      qty: 1,
      unitPrice: (Number(line.qty) || 1) * (Number(line.unitPrice) || 0),
      uom: null,
      remark: line.remark,
      sortOrder: line.sortOrder,
    }));
  }
  if (item && Number(item.allocatedBudget) > 0) {
    // Budget created before line items: seed one row so saving does not wipe
    // the allocated amount.
    return [
      {
        description: item.description,
        category: item.category,
        qty: 1,
        unitPrice: Number(item.allocatedBudget),
        uom: null,
        remark: '',
      },
    ];
  }
  return [emptyBudgetLine()];
}

/**
 * Create/edit a budget request.
 *
 * The scope is one of Division or Internal Project/Programme; fiscal year,
 * requestor and the requested items are always required. Saving a draft and
 * submitting are separate buttons so a requester can prepare a budget before
 * putting it in the approval queue.
 */
export function BudgetFormDialog({
  item,
  onClose,
}: {
  item?: BudgetItem | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  const { data: divisionData } = useReferenceData('division');
  const { data: categoryData } = useReferenceData('budget_category');
  const { data: currencyData } = useReferenceData('currency');

  const divisions = toSelectOptions(divisionData);
  const categories = toSelectOptions(categoryData);
  const currencies = toSelectOptions(currencyData);

  const { data: internalProjects = [] } = useQuery({
    queryKey: ['internal-projects', 'budget-picker'],
    queryFn: async () => {
      const res = await apiClient.get('/internal-projects', { params: { limit: 100 } });
      return (res.data.data ?? []) as InternalProjectOption[];
    },
  });

  const [scope, setScope] = useState<BudgetScope>(
    item?.internalProjectId ? 'programme' : 'division'
  );
  const [division, setDivision] = useState(item?.division || '');
  const [internalProjectId, setInternalProjectId] = useState<number | null>(
    item?.internalProjectId ?? null
  );
  const [fiscalYear, setFiscalYear] = useState(
    item?.fiscalYear || String(new Date().getFullYear())
  );
  const [currency, setCurrency] = useState(item?.currency || 'MYR');
  const [description, setDescription] = useState(item?.description || '');
  const [details, setDetails] = useState(item?.details || '');
  const [lines, setLines] = useState<BudgetLineInput[]>(() => initialLines(item));

  // The requestor is the logged-in user on create, and the original raiser on
  // edit. It is never selectable.
  const requestorName =
    item?.requestedBy?.name ?? item?.requestor ?? user?.name ?? 'Your account';

  const canSubmit =
    !item || item.status === 'draft' || item.status === 'amendment_requested';
  const resubmitting = item?.status === 'amendment_requested';

  const total = useMemo(
    () =>
      lines.reduce(
        (sum, line) =>
          sum + Math.max(0, Number(line.qty) || 0) * Math.max(0, Number(line.unitPrice) || 0),
        0
      ),
    [lines]
  );

  const buildPayload = (): BudgetForm | null => {
    if (!description.trim()) {
      toast.error('Give the budget a description');
      return null;
    }
    if (!fiscalYear.trim() || fiscalYear.trim().length < 4) {
      toast.error('Enter the fiscal year');
      return null;
    }
    if (scope === 'division' && !division) {
      toast.error('Choose the division');
      return null;
    }
    if (scope === 'programme' && !internalProjectId) {
      toast.error('Choose the internal project / programme');
      return null;
    }
    const rowsWithData = lines.filter(
      (line) => line.category || Number(line.unitPrice) > 0 || (line.remark ?? '').trim()
    );
    if (rowsWithData.length === 0) {
      toast.error('Add at least one category allocation');
      return null;
    }
    if (rowsWithData.some((line) => !line.category)) {
      toast.error('Choose a budget category for every allocation row');
      return null;
    }
    if (rowsWithData.some((line) => !(Number(line.unitPrice) > 0))) {
      toast.error('Enter a requested amount for every category');
      return null;
    }
    if (rowsWithData.some((line) => !line.description?.trim())) {
      toast.error('Add the item description for every category allocation');
      return null;
    }
    const cleanLines = rowsWithData;
    if (total <= 0) {
      toast.error('The requested allocation must total more than zero');
      return null;
    }

    return {
      scope,
      division: scope === 'division' ? division : null,
      internalProjectId: scope === 'programme' ? internalProjectId : null,
      fiscalYear: fiscalYear.trim(),
      currency,
      description: description.trim(),
      details: details.trim() || null,
      lines: cleanLines.map((line, index) => ({
        ...line,
        description:
          line.description?.trim() ||
          categories.find((category) => category.value === line.category)?.label ||
          line.category,
        qty: 1,
        unitPrice: Math.max(0, Number(line.unitPrice) || 0),
        uom: null,
        sortOrder: index,
      })),
    };
  };

  const saveMutation = useMutation({
    mutationFn: async (mode: 'draft' | 'submit') => {
      const payload = buildPayload();
      if (!payload) throw new Error('invalid');
      const saved = item
        ? await budgetApi.update(item.id, payload)
        : await budgetApi.create(payload);
      if (mode === 'submit') return budgetApi.submit(saved.id);
      return saved;
    },
    onSuccess: (_data, mode) => {
      queryClient.invalidateQueries({ queryKey: ['budget'] });
      queryClient.invalidateQueries({ queryKey: ['budget-summary'] });
      queryClient.invalidateQueries({ queryKey: ['budget-fiscal-years'] });
      queryClient.invalidateQueries({ queryKey: ['budget-detail'] });
      queryClient.invalidateQueries({ queryKey: ['budget-options'] });
      toast.success(
        mode === 'submit'
          ? resubmitting
            ? 'Budget resubmitted for approval'
            : 'Budget submitted for approval'
          : 'Budget saved'
      );
      onClose();
    },
    onError: (error: any) => {
      if (error?.message === 'invalid') return;
      toast.error(budgetErrorMessage(error, 'Could not save the budget'));
    },
  });

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={item ? 'Edit budget request' : 'New budget request'}
      description={
        item
          ? 'Update the budget details. Changes are recorded in the revision history.'
          : 'Request a budget for a division or an internal project/programme.'
      }
      maxWidth="2xl"
      onSubmit={() => saveMutation.mutate('draft')}
      footer={
        <div className="flex flex-col-reverse gap-2 border-t border-border/60 p-4 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => saveMutation.mutate('draft')}
            disabled={saveMutation.isPending}
          >
            {saveMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {canSubmit ? 'Save draft' : 'Save changes'}
          </Button>
          {canSubmit && (
            <Button
              type="button"
              onClick={() => saveMutation.mutate('submit')}
              disabled={saveMutation.isPending}
            >
              {saveMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {resubmitting ? 'Save & resubmit' : 'Save & submit'}
            </Button>
          )}
        </div>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2 sm:col-span-2">
          <Label>Budget for *</Label>
          <RadioGroup
            value={scope}
            onValueChange={(value) => setScope(value as BudgetScope)}
            className="grid gap-2 sm:grid-cols-2"
          >
            <label className="flex cursor-pointer items-start gap-2 rounded-md border border-border/60 px-3 py-2 text-sm">
              <RadioGroupItem value="division" className="mt-0.5" />
              <span>
                <span className="font-medium">Division</span>
                <span className="block text-xs text-muted-foreground">
                  Departmental budget for the fiscal year
                </span>
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-2 rounded-md border border-border/60 px-3 py-2 text-sm">
              <RadioGroupItem value="programme" className="mt-0.5" />
              <span>
                <span className="font-medium">Internal project / programme</span>
                <span className="block text-xs text-muted-foreground">
                  Budget tied to a programme record
                </span>
              </span>
            </label>
          </RadioGroup>
        </div>

        {scope === 'division' ? (
          <div className="space-y-2">
            <Label>Division *</Label>
            <Select value={division || undefined} onValueChange={setDivision}>
              <SelectTrigger>
                <SelectValue placeholder="Select division" />
              </SelectTrigger>
              <SelectContent>
                {divisions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : (
          <div className="space-y-2">
            <Label>Internal project / programme *</Label>
            <Select
              value={internalProjectId ? String(internalProjectId) : undefined}
              onValueChange={(value) => setInternalProjectId(Number(value))}
            >
              <SelectTrigger>
                <SelectValue placeholder="Select programme" />
              </SelectTrigger>
              <SelectContent>
                {internalProjects.length === 0 ? (
                  <SelectItem value="none" disabled>
                    No internal projects yet
                  </SelectItem>
                ) : (
                  internalProjects.map((project) => (
                    <SelectItem key={project.id} value={String(project.id)}>
                      {project.name}
                    </SelectItem>
                  ))
                )}
              </SelectContent>
            </Select>
          </div>
        )}

        <div className="space-y-2">
          <Label>Fiscal year *</Label>
          <Input
            value={fiscalYear}
            onChange={(event) => setFiscalYear(event.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
            placeholder="2026"
            inputMode="numeric"
          />
        </div>

        <div className="space-y-2">
          <Label>Requested by</Label>
          <div className="flex h-9 items-center rounded-md border border-border/60 bg-muted/30 px-3 text-sm">
            {requestorName}
          </div>
          <p className="text-[11px] text-muted-foreground">
            Detected from the account raising this request.
          </p>
        </div>

        <div className="space-y-2">
          <Label>Currency</Label>
          <Select value={currency} onValueChange={setCurrency}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {currencies.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2 sm:col-span-2">
          <Label>Description *</Label>
          <Input
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="e.g. FY2026 IT hardware and subscriptions"
          />
        </div>

        <div className="space-y-2 sm:col-span-2">
          <Label>Purpose / details</Label>
          <Textarea
            value={details}
            onChange={(event) => setDetails(event.target.value)}
            placeholder="Why this budget is needed"
            rows={3}
          />
        </div>
      </div>

      <BudgetLineEditor
        lines={lines}
        onChange={setLines}
        categories={categories}
        currency={currency}
      />

      {item?.reviewComment && item.status === 'amendment_requested' && (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">
          <span className="font-medium">Amendment requested: </span>
          {item.reviewComment}
        </div>
      )}
    </FormDialog>
  );
}
