import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Briefcase, Pencil, Plus, Trash2 } from 'lucide-react';
import apiClient from '@/api/client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { FormDialog } from '@/components/ui/form-dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import toast from '@/lib/toast';

/**
 * Functional job titles. Distinct from Position (org role) and grade: several
 * people can share "System Analyst" while holding different positions.
 */
export interface JobTitleRecord {
  id: number;
  name: string;
  _count?: { employees: number };
}

function errMessage(err: any, fallback: string): string {
  return err?.response?.data?.error || err?.response?.data?.message || fallback;
}

export function JobTitlesPanel() {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<JobTitleRecord | null>(null);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<JobTitleRecord | null>(null);

  const { data: titles = [], isLoading } = useQuery({
    queryKey: ['job-titles'],
    queryFn: async () => {
      const res = await apiClient.get('/references');
      return (res.data.data.jobTitles ?? []) as JobTitleRecord[];
    },
  });

  const remove = useMutation({
    mutationFn: (title: JobTitleRecord) => apiClient.delete(`/references/job-titles/${title.id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['job-titles'] });
      queryClient.invalidateQueries({ queryKey: ['references'] });
      setDeleting(null);
      toast.success('Job title deleted');
    },
    onError: (err: any) => {
      setDeleting(null);
      toast.error(errMessage(err, 'Could not delete the job title'));
    },
  });

  return (
    <div>
      <div className="flex items-center justify-between gap-3 border-b border-border/40 p-4">
        <div>
          <h3 className="text-sm font-semibold dark:text-gray-300 text-gray-800">Job titles</h3>
          <p className="text-xs text-muted-foreground">
            The functional title on a person&apos;s record. It is not the position and not the grade —
            a team lead and an analyst can share one job title.
          </p>
        </div>
        <Button size="sm" onClick={() => setAdding(true)}>
          <Plus className="mr-1.5 h-4 w-4" /> Add job title
        </Button>
      </div>
      {isLoading ? (
        <div className="space-y-3 p-6">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
      ) : titles.length === 0 ? (
        <div className="flex flex-col items-center py-12">
          <Briefcase className="mb-3 h-6 w-6 text-muted-foreground" />
          <p className="text-sm font-medium">No job titles yet</p>
          <Button size="sm" variant="outline" className="mt-3" onClick={() => setAdding(true)}>
            <Plus className="mr-2 h-4 w-4" /> Add first job title
          </Button>
        </div>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Name</TableHead>
              <TableHead className="w-32">Employees</TableHead>
              <TableHead className="pr-4 text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {titles.map((title) => (
              <TableRow key={title.id}>
                <TableCell className="pl-4 font-medium">{title.name}</TableCell>
                <TableCell>
                  <Badge variant="outline" className="font-normal">{title._count?.employees ?? 0}</Badge>
                </TableCell>
                <TableCell className="pr-4 text-right">
                  <Button variant="ghost" size="sm" title="Edit" onClick={() => setEditing(title)}><Pencil className="h-4 w-4" /></Button>
                  <Button variant="ghost" size="sm" title="Delete" onClick={() => setDeleting(title)}><Trash2 className="h-4 w-4 text-red-600" /></Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {(adding || editing) && (
        <JobTitleDialog item={editing} onClose={() => { setAdding(false); setEditing(null); }} />
      )}
      {deleting && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setDeleting(null)}
          title="Delete job title?"
          description={`"${deleting.name}" will be removed. This is refused if anyone still holds it.`}
          confirmLabel="Delete"
          onConfirm={() => remove.mutate(deleting)}
          isConfirming={remove.isPending}
        />
      )}
    </div>
  );
}

function JobTitleDialog({ item, onClose }: { item: JobTitleRecord | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(item?.name ?? '');
  const save = useMutation({
    mutationFn: () =>
      item
        ? apiClient.put(`/references/job-titles/${item.id}`, { name: name.trim() })
        : apiClient.post('/references/job-titles', { name: name.trim() }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['job-titles'] });
      queryClient.invalidateQueries({ queryKey: ['references'] });
      toast.success(item ? 'Job title updated' : 'Job title created');
      onClose();
    },
    onError: (err: any) => toast.error(errMessage(err, 'Could not save the job title')),
  });

  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title={item ? 'Edit job title' : 'New job title'}
      description="Shown on the employee record, separate from their position and grade."
      maxWidth="sm"
      submitLabel={item ? 'Save' : 'Create'}
      isSubmitting={save.isPending}
      onSubmit={() => {
        if (name.trim().length < 2) {
          toast.error('Name must be at least 2 characters');
          return;
        }
        save.mutate();
      }}
    >
      <div className="space-y-2">
        <Label>Name *</Label>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="System Analyst" autoFocus />
      </div>
    </FormDialog>
  );
}
