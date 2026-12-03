import {
  CheckCircle2,
  FilePlus2,
  MessageSquareWarning,
  Pencil,
  RotateCcw,
  Send,
  XCircle,
} from 'lucide-react';
import { useReferenceData, toSelectOptions } from '@/hooks/useReferenceData';
import type { BudgetRevision, BudgetRevisionChangeField } from '@/types';
import { formatDateTime, formatStatus } from '@/lib/utils';

const EVENT_META: Record<
  string,
  { label: string; icon: typeof FilePlus2; tone: string }
> = {
  created: { label: 'Created', icon: FilePlus2, tone: 'text-muted-foreground' },
  updated: { label: 'Edited', icon: Pencil, tone: 'text-blue-600 dark:text-blue-400' },
  submitted: { label: 'Submitted for approval', icon: Send, tone: 'text-blue-600 dark:text-blue-400' },
  resubmitted: { label: 'Resubmitted', icon: RotateCcw, tone: 'text-blue-600 dark:text-blue-400' },
  amendment_requested: {
    label: 'Amendment requested',
    icon: MessageSquareWarning,
    tone: 'text-amber-600 dark:text-amber-400',
  },
  approved: { label: 'Approved', icon: CheckCircle2, tone: 'text-emerald-600 dark:text-emerald-400' },
  rejected: { label: 'Rejected', icon: XCircle, tone: 'text-destructive' },
};

function displayValue(
  field: string,
  value: unknown,
  categoryLabel: (value: string) => string,
  divisionLabel: (value: string) => string,
  formatMoney: (value: number) => string
): string {
  if (value === null || value === undefined || value === '') return '—';
  if (field === 'category') return categoryLabel(String(value));
  if (field === 'division') return divisionLabel(String(value));
  if (field === 'unitPrice') return formatMoney(Number(value) || 0);
  if (field === 'status') return formatStatus(String(value));
  return String(value);
}

function ChangeLine({
  change,
  formatValue,
}: {
  change: BudgetRevisionChangeField;
  formatValue: (field: string, value: unknown) => string;
}) {
  return (
    <li className="text-[11px]">
      <span className="text-muted-foreground">{change.label ?? change.field}: </span>
      <span className="line-through decoration-muted-foreground/50">
        {formatValue(change.field, change.from)}
      </span>
      <span className="mx-1 text-muted-foreground">→</span>
      <span className="font-medium">{formatValue(change.field, change.to)}</span>
    </li>
  );
}

/**
 * Append-only request history.
 *
 * Each revision stores the record at that point plus the diff computed against
 * the previous version, so the timeline reads as "what changed" without
 * replaying snapshots client-side. Ordered oldest → newest: first request to
 * approval.
 */
export function BudgetRevisionTimeline({
  revisions,
  currency = 'MYR',
}: {
  revisions: BudgetRevision[];
  currency?: string;
}) {
  const { data: categoryData } = useReferenceData('budget_category');
  const categories = toSelectOptions(categoryData);
  const categoryLabel = (value: string) =>
    categories.find((category) => category.value === value)?.label ?? value;

  const { data: divisionData } = useReferenceData('division');
  const divisions = toSelectOptions(divisionData);
  const divisionLabel = (value: string) =>
    divisions.find((division) => division.value === value)?.label ?? value;

  const formatMoney = (value: number) =>
    new Intl.NumberFormat('en-MY', {
      style: 'currency',
      currency: currency || 'MYR',
      minimumFractionDigits: 2,
    }).format(Number(value) || 0);

  const formatValue = (field: string, value: unknown) =>
    displayValue(field, value, categoryLabel, divisionLabel, formatMoney);

  if (revisions.length === 0) {
    return (
      <p className="py-6 text-center text-sm text-muted-foreground">
        No revision history yet.
      </p>
    );
  }

  return (
    <ol className="relative space-y-5 border-l border-border/60 pl-5">
      {revisions.map((revision) => {
        const meta = EVENT_META[revision.event] ?? {
          label: revision.event.replace(/_/g, ' '),
          icon: Pencil,
          tone: 'text-muted-foreground',
        };
        const Icon = meta.icon;
        const changes = revision.changes;

        return (
          <li key={revision.id} className="relative">
            <span className="absolute -left-[27px] top-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full border border-border bg-background">
              <Icon className={`h-2.5 w-2.5 ${meta.tone}`} />
            </span>

            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className={`text-sm font-medium ${meta.tone}`}>{meta.label}</span>
              <span className="text-[11px] text-muted-foreground">
                v{revision.version} · {revision.actor?.name ?? 'System'} ·{' '}
                {formatDateTime(revision.createdAt)}
              </span>
            </div>

            {revision.comment && (
              <p className="mt-1 rounded-md border border-border/60 bg-muted/30 px-2.5 py-1.5 text-xs">
                {revision.comment}
              </p>
            )}

            {changes && (
              <div className="mt-1.5 space-y-1.5">
                {changes.fields.length > 0 && (
                  <ul className="space-y-0.5">
                    {changes.fields.map((change) => (
                      <ChangeLine key={change.field} change={change} formatValue={formatValue} />
                    ))}
                  </ul>
                )}

                {changes.total && (
                  <p className="text-[11px]">
                    <span className="text-muted-foreground">Total: </span>
                    {formatMoney(changes.total.from)} →{' '}
                    <span className="font-medium">{formatMoney(changes.total.to)}</span>{' '}
                    <span
                      className={
                        changes.total.delta >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-destructive'
                      }
                    >
                      ({changes.total.delta >= 0 ? '+' : ''}
                      {formatMoney(changes.total.delta)})
                    </span>
                  </p>
                )}

                {(changes.lines.added.length > 0 ||
                  changes.lines.removed.length > 0 ||
                  changes.lines.updated.length > 0) && (
                  <ul className="space-y-0.5 text-[11px]">
                    {changes.lines.added.map((line) => (
                      <li key={`add-${line.id}`} className="text-emerald-600 dark:text-emerald-400">
                        + {line.description} ({line.qty} × {formatMoney(line.unitPrice)})
                      </li>
                    ))}
                    {changes.lines.removed.map((line) => (
                      <li key={`remove-${line.id}`} className="text-destructive">
                        − {line.description} ({line.qty} × {formatMoney(line.unitPrice)})
                      </li>
                    ))}
                    {changes.lines.updated.map((line) => (
                      <li key={`update-${line.id}`}>
                        <span className="font-medium">{line.description}</span>
                        <ul className="ml-3 mt-0.5 space-y-0.5">
                          {line.fields.map((change) => (
                            <ChangeLine
                              key={`${line.id}-${change.field}`}
                              change={change}
                              formatValue={formatValue}
                            />
                          ))}
                        </ul>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
