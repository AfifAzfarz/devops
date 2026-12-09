import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Download } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DatePicker } from '@/components/ui/date-picker';
import { RichTextEditor } from '@/components/ui/rich-text-editor';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useAuth } from '@/hooks/useAuth';
import { approvalsApi } from '@/api/approvals';
import { hiringApi } from '@/api/hiring';
import { formatMYR } from '@/lib/format';
import toast from '@/lib/toast';

export function HiringRequestDetailPage() {
  const { id = '' } = useParams();
  const requestId = Number(id);
  const queryClient = useQueryClient();
  const { can } = useAuth();
  const canManage = can('hr.hiring.manage');
  const canHire = canManage && can('hr.user.create');

  const { data: request } = useQuery({ queryKey: ['hiring-request', requestId], queryFn: () => hiringApi.getRequest(requestId), enabled: !!requestId });
  const { data: applications = [] } = useQuery({ queryKey: ['hiring-applications'], queryFn: () => hiringApi.listApplications() });
  const { data: history = [] } = useQuery({
    queryKey: ['hiring-approvals', requestId],
    queryFn: () => approvalsApi.history('HiringRequest', requestId),
    enabled: !!requestId,
  });

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [headcount, setHeadcount] = useState('1');
  const [closingDate, setClosingDate] = useState('');
  const [hiringId, setHiringId] = useState<number | null>(null);

  useEffect(() => {
    if (!request) return;
    setTitle(request.title);
    setDescription(request.publishedDescriptionHtml ?? request.position?.jobDescriptionHtml ?? '');
    setHeadcount(String(request.headcount));
    setClosingDate(request.closingDate ? request.closingDate.slice(0, 10) : '');
  }, [request]);

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['hiring-request', requestId] });
    queryClient.invalidateQueries({ queryKey: ['hiring-requests'] });
    queryClient.invalidateQueries({ queryKey: ['hiring-applications'] });
  };

  const withdraw = useMutation({ mutationFn: () => hiringApi.withdraw(requestId), onSuccess: () => { invalidate(); toast.success('Request withdrawn'); }, onError: (e: any) => toast.error(e?.response?.data?.error || 'Withdraw failed') });
  const prepare = useMutation({ mutationFn: () => hiringApi.prepare(requestId, { title, descriptionHtml: description, headcount: Number(headcount), closingDate: closingDate || null }), onSuccess: () => { invalidate(); toast.success('Opening prepared'); }, onError: (e: any) => toast.error(e?.response?.data?.error || 'Prepare failed') });
  const publish = useMutation({ mutationFn: () => hiringApi.publish(requestId), onSuccess: () => { invalidate(); toast.success('Opening published'); }, onError: (e: any) => toast.error(e?.response?.data?.error || 'Publish failed') });
  const close = useMutation({ mutationFn: () => hiringApi.close(requestId), onSuccess: () => { invalidate(); toast.success('Opening closed'); }, onError: (e: any) => toast.error(e?.response?.data?.error || 'Close failed') });
  const statusMutation = useMutation({ mutationFn: ({ id: appId, status }: { id: number; status: string }) => hiringApi.applicationStatus(appId, status), onSuccess: invalidate, onError: (e: any) => toast.error(e?.response?.data?.error || 'Status update failed') });
  const hire = useMutation({ mutationFn: (appId: number) => hiringApi.hire(appId), onSuccess: (result) => { invalidate(); setHiringId(null); toast.success(`Onboarded as ${result.employeeId}`); }, onError: (e: any) => toast.error(e?.response?.data?.error || 'Onboarding failed') });
  const rows = applications.filter((application) => application.hiringRequestId === requestId);

  if (!request) return <p className="text-sm text-muted-foreground">Loading request…</p>;

  return (
    <div className="space-y-4">
      <PageHeader title={request.title} description={`${request.requestNumber} · ${request.division} · ${request.status.replace(/_/g, ' ')}`}>
        <Button asChild variant="outline"><Link to="/hr/hiring"><ArrowLeft className="mr-2 h-4 w-4" />Back</Link></Button>
      </PageHeader>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle className="text-base">Request detail</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p className="whitespace-pre-wrap">{request.justification}</p>
            <div className="flex flex-wrap gap-4 text-muted-foreground">
              <span>Headcount: {request.headcount}</span>
              <span>Grade: {request.gradeCode ?? '—'}</span>
              <span>Estimate: {request.salaryMin != null ? formatMYR(request.salaryMin) : '—'} – {request.salaryMax != null ? formatMYR(request.salaryMax) : '—'}</span>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base">Approval trail</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {history.length === 0 ? <p className="text-muted-foreground">No approval history yet.</p> : history.map((entry) => (
              <div key={entry.id} className="flex justify-between gap-2 border-b py-1 last:border-0">
                <span>{entry.approver.name}</span><Badge variant="outline">{entry.status}</Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {canManage && ['approved', 'preparing', 'published'].includes(request.status) && (
        <Card>
          <CardHeader><CardTitle className="text-base">Prepare opening</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-2"><Label>Title</Label><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Job title" /></div>
              <div className="space-y-2"><Label>Headcount</Label><Input type="number" min={1} value={headcount} onChange={(e) => setHeadcount(e.target.value)} /></div>
              <div className="space-y-2"><Label>Closing date</Label><DatePicker value={closingDate} onChange={setClosingDate} placeholder="Select date" /></div>
            </div>
            <div className="space-y-2">
              <Label>Job description</Label>
              <RichTextEditor value={description} onChange={setDescription} placeholder="Describe the role..." />
            </div>
            <div className="flex flex-wrap gap-2">
              {request.status === 'approved' && <Button disabled={prepare.isPending} onClick={() => prepare.mutate()}>Save preparation</Button>}
              {(request.status === 'approved' || request.status === 'preparing') && <Button disabled={publish.isPending} onClick={() => publish.mutate()}>Publish opening</Button>}
              {request.status === 'published' && <Button variant="outline" disabled={close.isPending} onClick={() => close.mutate()}>Close opening</Button>}
            </div>
          </CardContent>
        </Card>
      )}

      {canManage && ['draft', 'under_review'].includes(request.status) && (
        <Button variant="outline" disabled={withdraw.isPending} onClick={() => withdraw.mutate()}>Withdraw request</Button>
      )}

      {canViewApplicationsRow(can, canManage) && (
        <Card>
          <CardHeader><CardTitle className="text-base">Applications ({rows.length})</CardTitle></CardHeader>
          <CardContent>
            {rows.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">No applications yet.</p> : (
              <Table>
                <TableHeader><TableRow><TableHead>Applicant</TableHead><TableHead>Expected salary</TableHead><TableHead>Start</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
                <TableBody>
                  {rows.map((application) => (
                    <TableRow key={application.id}>
                      <TableCell><div className="font-medium">{application.contactName}</div><div className="text-[11px] text-muted-foreground">{application.email}</div></TableCell>
                      <TableCell>{formatMYR(application.expectedSalary)}</TableCell>
                      <TableCell>{application.earliestStartDate.slice(0, 10)}</TableCell>
                      <TableCell><Badge variant="outline">{application.status.replace(/_/g, ' ')}</Badge></TableCell>
                      <TableCell>
                        <div className="flex justify-end gap-1">
                          <Button asChild variant="ghost" size="sm" title="Download résumé"><a href={hiringApi.resumeUrl(application.id)}><Download className="h-4 w-4" /></a></Button>
                          {application.status !== 'hired' && (
                            <>
                              <Button variant="ghost" size="sm" disabled={statusMutation.isPending} onClick={() => statusMutation.mutate({ id: application.id, status: 'shortlisted' })}>Shortlist</Button>
                              {canHire && <Button size="sm" disabled={hire.isPending} onClick={() => setHiringId(application.id)}>Hire</Button>}
                            </>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}

      <ConfirmDialog
        open={hiringId !== null}
        onOpenChange={(open) => !open && setHiringId(null)}
        title="Hire this applicant?"
        description="A staff account will be created with a one-time setup link sent to their verified email."
        confirmLabel="Hire and create account"
        isConfirming={hire.isPending}
        onConfirm={() => hiringId && hire.mutate(hiringId)}
      />
    </div>
  );
}

function canViewApplicationsRow(can: (permission: string) => boolean, canManage: boolean) {
  return canManage || can('hr.applicant.view');
}
