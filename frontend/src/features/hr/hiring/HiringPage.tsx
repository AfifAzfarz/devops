import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuth } from '@/hooks/useAuth';
import { hiringApi, type HiringRequest } from '@/api/hiring';
import toast from '@/lib/toast';
import { HiringRequestDialog } from './HiringRequestDialog';

/** Hiring entry point: personnel requests and the applications they receive. */
export function HiringPage() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const open = params.get('open');
  const [creating, setCreating] = useState(false);

  const canRequest = can('hr.hiring.request.create');
  const canManage = can('hr.hiring.manage');
  const canViewApplications = can('hr.applicant.view') || canManage;

  const { data: requests = [], isLoading } = useQuery({ queryKey: ['hiring-requests'], queryFn: () => hiringApi.listRequests() });
  const { data: applications = [] } = useQuery({
    queryKey: ['hiring-applications'],
    queryFn: () => hiringApi.listApplications(),
    enabled: canViewApplications,
  });

  // Notification deep links (?open=<id>) land straight on the request.
  useEffect(() => {
    if (open && requests.some((request) => request.id === Number(open))) {
      navigate(`/hr/hiring/${open}`, { replace: true });
    }
  }, [open, requests, navigate]);

  const createMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) => hiringApi.createRequest(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['hiring-requests'] });
      setCreating(false);
      toast.success('Hiring request created as a draft');
    },
    onError: (error: any) => toast.error(error?.response?.data?.error || 'Could not create the request'),
  });

  const submitMutation = useMutation({
    mutationFn: (id: number) => hiringApi.submit(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['hiring-requests'] });
      toast.success('Hiring request submitted for approval');
    },
    onError: (error: any) => toast.error(error?.response?.data?.error || 'Could not submit the request'),
  });

  const statusVariant = (status: string) =>
    status === 'published' ? 'default' : status === 'approved' ? 'secondary' : status === 'rejected' || status === 'cancelled' ? 'destructive' : 'outline';

  return (
    <div className="space-y-4">
      <PageHeader title="Hiring" description="Request personnel, track approvals and review public applicants.">
        {canRequest && <Button onClick={() => setCreating(true)}><Plus className="mr-2 h-4 w-4" />Request hire</Button>}
      </PageHeader>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Personnel requests</CardTitle></CardHeader>
        <CardContent>
          {isLoading ? <p className="py-6 text-center text-sm text-muted-foreground">Loading requests…</p> : requests.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No hiring requests yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Request</TableHead><TableHead>Division</TableHead><TableHead>Job title / Position</TableHead>
                  <TableHead>Status</TableHead><TableHead className="text-right">Applications</TableHead><TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {requests.map((request: HiringRequest) => (
                  <TableRow key={request.id}>
                    <TableCell>
                      <Link to={`/hr/hiring/${request.id}`} className="font-medium hover:underline">{request.title}</Link>
                      <p className="text-[11px] text-muted-foreground">{request.requestNumber} · {request.requester?.name ?? '—'}</p>
                    </TableCell>
                    <TableCell>{request.division}</TableCell>
                    <TableCell>
                      <div>{request.jobTitle?.name ?? '—'}</div>
                      <p className="text-[11px] text-muted-foreground">{[request.position?.name, request.gradeCode].filter(Boolean).join(' · ') || 'No position'}</p>
                    </TableCell>
                    <TableCell><Badge variant={statusVariant(request.status) as any}>{request.status.replace(/_/g, ' ')}</Badge></TableCell>
                    <TableCell className="text-right tabular-nums">{request._count?.applications ?? 0}</TableCell>
                    <TableCell className="text-right">
                      {request.status === 'draft' && canRequest && (
                        <Button size="sm" variant="outline" disabled={submitMutation.isPending} onClick={() => submitMutation.mutate(request.id)}>Submit</Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {canViewApplications && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Applications</CardTitle></CardHeader>
          <CardContent>
            {applications.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">No applications yet.</p> : (
              <Table>
                <TableHeader><TableRow><TableHead>Applicant</TableHead><TableHead>Opening</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Expected salary</TableHead></TableRow></TableHeader>
                <TableBody>
                  {applications.map((application) => (
                    <TableRow key={application.id}>
                      <TableCell>
                        <Link to={`/hr/hiring/${application.hiringRequestId}`} className="font-medium hover:underline">{application.contactName}</Link>
                        <p className="text-[11px] text-muted-foreground">{application.email}</p>
                      </TableCell>
                      <TableCell>{application.hiringRequest?.title ?? '—'}</TableCell>
                      <TableCell><Badge variant="outline">{application.status.replace(/_/g, ' ')}</Badge></TableCell>
                      <TableCell className="text-right tabular-nums">MYR {Number(application.expectedSalary).toLocaleString()}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}

      {creating && (
        <HiringRequestDialog
          open
          onClose={() => setCreating(false)}
          isSubmitting={createMutation.isPending}
          onSubmit={(payload) => createMutation.mutate(payload)}
        />
      )}
    </div>
  );
}
