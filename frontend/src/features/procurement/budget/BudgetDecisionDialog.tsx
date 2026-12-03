import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import toast from '@/lib/toast';
import { budgetApi, budgetErrorMessage } from '@/api/budget';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { FormDialog } from '@/components/ui/form-dialog';

export type BudgetDecisionMode = 'approve' | 'amend' | 'reject';

const META: Record<
  BudgetDecisionMode,
  { title: string; description: string; submit: string; requireComment: boolean }
> = {
  approve: {
    title: 'Approve budget',
    description: 'Approving releases this budget for expenditure.',
    submit: 'Approve',
    requireComment: false,
  },
  amend: {
    title: 'Request an amendment',
    description:
      'The requester can edit the budget and resubmit it. Explain what needs to change.',
    submit: 'Request amendment',
    requireComment: true,
  },
  reject: {
    title: 'Reject budget',
    description: 'This ends the request. The reason is kept in the audit trail.',
    submit: 'Reject',
    requireComment: true,
  },
};

/**
 * One dialog for the three approver actions. Amendment and rejection carry a
 * mandatory comment — that sentence is what the requester and the revision
 * timeline see.
 */
export function BudgetDecisionDialog({
  budgetId,
  budgetDescription,
  mode,
  onClose,
  onDone,
}: {
  budgetId: number;
  budgetDescription: string;
  mode: BudgetDecisionMode;
  onClose: () => void;
  onDone: (updated: unknown) => void;
}) {
  const queryClient = useQueryClient();
  const [comment, setComment] = useState('');
  const meta = META[mode];

  const mutation = useMutation({
    mutationFn: () => {
      if (mode === 'approve') return budgetApi.approve(budgetId, comment.trim() || undefined);
      if (mode === 'amend') return budgetApi.requestAmendment(budgetId, comment.trim());
      return budgetApi.reject(budgetId, comment.trim());
    },
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: ['budget'] });
      queryClient.invalidateQueries({ queryKey: ['budget-summary'] });
      queryClient.invalidateQueries({ queryKey: ['budget-fiscal-years'] });
      queryClient.invalidateQueries({ queryKey: ['budget-options'] });
      queryClient.invalidateQueries({ queryKey: ['budget-detail', budgetId] });
      toast.success(
        mode === 'approve'
          ? 'Budget approved'
          : mode === 'amend'
            ? 'Amendment requested'
            : 'Budget rejected'
      );
      onDone(updated);
      onClose();
    },
    onError: (error: any) =>
      toast.error(budgetErrorMessage(error, 'Could not record the decision')),
  });

  const handleSubmit = () => {
    if (meta.requireComment && comment.trim().length < 3) {
      toast.error('Give a reason (at least 3 characters)');
      return;
    }
    mutation.mutate();
  };

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={meta.title}
      description={meta.description}
      maxWidth="md"
      onSubmit={handleSubmit}
      footer={
        <div className="flex flex-col-reverse gap-2 border-t border-border/60 pt-4 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant={mode === 'reject' ? 'destructive' : 'default'}
            onClick={handleSubmit}
            disabled={mutation.isPending}
          >
            {meta.submit}
          </Button>
        </div>
      }
    >
      <div className="rounded-md border border-border/60 bg-muted/30 px-3 py-2 text-sm">
        {budgetDescription}
      </div>
      <div className="space-y-1.5">
        <Label>
          Comment {meta.requireComment ? '*' : '(optional)'}
        </Label>
        <Textarea
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          placeholder={
            mode === 'amend'
              ? 'e.g. Split the hardware line into two quotations'
              : mode === 'reject'
                ? 'e.g. Not budgeted for this fiscal year'
                : 'Optional note for the requester'
          }
          rows={3}
        />
      </div>
    </FormDialog>
  );
}
