import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FormDialog } from '@/components/ui/form-dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DatePicker } from '@/components/ui/date-picker';
import { RichListBox } from '@/components/ui/rich-listbox';
import apiClient from '@/api/client';
import { useReferenceData, toSelectOptions } from '@/hooks/useReferenceData';

interface PositionOption { id: number; name: string; gradeCode: string | null }
interface JobTitleOption { id: number; name: string }

/** Create a personnel request. Salary is deliberately optional: policies
 *  with amount tiers apply only when the requester supplies an estimate. */
export function HiringRequestDialog({
  open,
  onClose,
  isSubmitting,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  isSubmitting: boolean;
  onSubmit: (payload: Record<string, unknown>) => void;
}) {
  const { data: divisions = [] } = useReferenceData('division');
  const { data: catalogue } = useQuery({
    queryKey: ['references'],
    queryFn: async () => (await apiClient.get('/references')).data.data as {
      positions: PositionOption[];
      jobTitles: JobTitleOption[];
    },
  });
  const positions = catalogue?.positions ?? [];
  const jobTitles = catalogue?.jobTitles ?? [];

  const [positionId, setPositionId] = useState('');
  const [jobTitleId, setJobTitleId] = useState('');
  const [title, setTitle] = useState('');
  const [division, setDivision] = useState('');
  const [justification, setJustification] = useState('');
  const [headcount, setHeadcount] = useState('1');
  const [salaryMin, setSalaryMin] = useState('');
  const [salaryMax, setSalaryMax] = useState('');
  const [closingDate, setClosingDate] = useState('');

  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title="Request new hire"
      description="Submit for approval before HR can publish the opening."
      maxWidth="lg"
      isSubmitting={isSubmitting}
      submitLabel="Submit request"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({
          positionId: positionId ? Number(positionId) : null,
          jobTitleId: jobTitleId ? Number(jobTitleId) : null,
          title: title || undefined,
          division,
          justification,
          headcount: Number(headcount) || 1,
          salaryMin: salaryMin ? Number(salaryMin) : null,
          salaryMax: salaryMax ? Number(salaryMax) : null,
          closingDate: closingDate || null,
        });
      }}
    >
      <div className="space-y-4">
        <div className="space-y-2">
          <Label>Job title</Label>
          <RichListBox
            value={jobTitleId}
            onChange={setJobTitleId}
            items={jobTitles.map((title) => ({ value: String(title.id), label: title.name }))}
            placeholder="Functional title, e.g. System Analyst"
            searchPlaceholder="Search job titles..."
            emptyMessage="No job titles found."
          />
        </div>
        <div className="space-y-2">
          <Label>Position</Label>
          <RichListBox
            value={positionId}
            onChange={setPositionId}
            items={positions.map((position) => ({
              value: String(position.id),
              label: position.name,
              description: position.gradeCode ?? 'No grade',
            }))}
            placeholder="Pick a position..."
            searchPlaceholder="Search positions..."
            emptyMessage="No positions found."
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label>Division *</Label>
            <Select value={division} onValueChange={setDivision}>
              <SelectTrigger><SelectValue placeholder="Select division..." /></SelectTrigger>
              <SelectContent>
                {toSelectOptions(divisions).map((option) => (
                  <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Headcount</Label>
            <Input type="number" min={1} max={100} value={headcount} onChange={(e) => setHeadcount(e.target.value)} placeholder="1" />
          </div>
        </div>
        <div className="space-y-2">
          <Label>Title (if no position)</Label>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Graduate Engineer" />
        </div>
        <div className="space-y-2">
          <Label>Justification *</Label>
          <Textarea value={justification} onChange={(e) => setJustification(e.target.value)} placeholder="Why is this position needed?" rows={3} />
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-2">
            <Label>Salary min (optional)</Label>
            <Input type="number" min={0} step="any" value={salaryMin} onChange={(e) => setSalaryMin(e.target.value)} placeholder="0.00" />
          </div>
          <div className="space-y-2">
            <Label>Salary max (optional)</Label>
            <Input type="number" min={0} step="any" value={salaryMax} onChange={(e) => setSalaryMax(e.target.value)} placeholder="0.00" />
          </div>
          <div className="space-y-2">
            <Label>Closing date</Label>
            <DatePicker value={closingDate} onChange={setClosingDate} placeholder="Select date" />
          </div>
        </div>
      </div>
    </FormDialog>
  );
}
