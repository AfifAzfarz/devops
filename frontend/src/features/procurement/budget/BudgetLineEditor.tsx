import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import type { BudgetLineInput } from '@/types';

export interface BudgetLineOption {
  value: string;
  label: string;
}

const emptyLine = (): BudgetLineInput => ({
  description: '',
  category: '',
  qty: 1,
  unitPrice: 0,
  uom: null,
  remark: '',
});

/** A budget line is a category allocation; `qty` is always 1. */
export function lineAmount(line: BudgetLineInput): number {
  return Math.max(0, Number(line.qty) || 0) * Math.max(0, Number(line.unitPrice) || 0);
}

/**
 * Category allocation table.
 *
 * The budget is one request ("FY2026 IT budget — 500,000"); the rows break it
 * down by category ("Hardware 100,000", "Software 100,000"). The allocation
 * amount is a lump sum, not a quantity × unit price, so the total is simply the
 * sum of the rows.
 */
export function BudgetLineEditor({
  lines,
  onChange,
  categories,
  currency = 'MYR',
  disabled = false,
}: {
  lines: BudgetLineInput[];
  onChange: (lines: BudgetLineInput[]) => void;
  categories: BudgetLineOption[];
  currency?: string;
  disabled?: boolean;
}) {
  const formatMoney = (value: number) =>
    new Intl.NumberFormat('en-MY', {
      style: 'currency',
      currency: currency || 'MYR',
      minimumFractionDigits: 2,
    }).format(Number.isFinite(value) ? value : 0);

  const update = (index: number, patch: Partial<BudgetLineInput>) => {
    const next = [...lines];
    next[index] = { ...next[index], ...patch };
    onChange(next);
  };

  const remove = (index: number) => {
    if (lines.length <= 1) return;
    onChange(lines.filter((_, i) => i !== index));
  };

  const total = lines.reduce((sum, line) => sum + lineAmount(line), 0);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm font-semibold">Budget items</p>
          <p className="text-xs text-muted-foreground">
            Split the requested budget into categories. The total is what gets requested.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onChange([...lines, emptyLine()])}
          disabled={disabled}
        >
          <Plus className="mr-1.5 h-4 w-4" />
          Add item
        </Button>
      </div>

      <div className="overflow-x-auto rounded-lg border border-border/50">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              <TableHead className="w-10">#</TableHead>
              <TableHead className="min-w-[180px]">Category *</TableHead>
              <TableHead className="min-w-[220px]">Item *</TableHead>
              <TableHead className="min-w-[170px]">Requested Amount *</TableHead>
              <TableHead>Remark</TableHead>
              <TableHead className="w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {lines.map((line, index) => (
              <TableRow key={line.id ?? `new-${index}`}>
                <TableCell className="text-muted-foreground">{index + 1}</TableCell>
                <TableCell>
                  <Select
                    value={line.category || undefined}
                    onValueChange={(value) => update(index, { category: value })}
                    disabled={disabled}
                  >
                    <SelectTrigger className="h-8 border-border/50 shadow-none">
                      <SelectValue placeholder="Select category" />
                    </SelectTrigger>
                    <SelectContent>
                      {categories.map((category) => (
                        <SelectItem key={category.value} value={category.value}>
                          {category.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </TableCell>
                <TableCell>
                  <Textarea
                    value={line.description}
                    onChange={(event) => update(index, { description: event.target.value })}
                    placeholder="e.g. GPU RTX 5090"
                    rows={1}
                    className="min-h-[34px] resize-none border-border/50 py-1.5 text-sm shadow-none"
                    disabled={disabled}
                  />
                </TableCell>
                <TableCell>
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    value={line.unitPrice}
                    onChange={(event) => {
                      const raw = event.target.value;
                      update(index, {
                        qty: 1,
                        unitPrice: raw === '' ? ('' as any) : parseFloat(raw) || 0,
                      });
                    }}
                    placeholder="0.00"
                    className="h-8 border-border/50 shadow-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    disabled={disabled}
                  />
                </TableCell>
                <TableCell>
                  <Input
                    value={line.remark || ''}
                    onChange={(event) => update(index, { remark: event.target.value })}
                    placeholder="Optional note"
                    className="h-8 border-border/50 shadow-none"
                    disabled={disabled}
                  />
                </TableCell>
                <TableCell>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-8 w-8 p-0 text-destructive"
                    onClick={() => remove(index)}
                    disabled={disabled || lines.length <= 1}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <div className="flex items-center justify-end gap-2">
        <span className="text-sm text-muted-foreground">Total requested</span>
        <span className="text-lg font-bold tabular-nums">{formatMoney(total)}</span>
      </div>
    </div>
  );
}

export { emptyLine as emptyBudgetLine };
