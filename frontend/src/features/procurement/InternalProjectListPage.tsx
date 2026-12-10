import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { FormDialog } from '@/components/ui/form-dialog';
import { Label } from '@/components/ui/label';
import { DatePicker } from '@/components/ui/date-picker';
import { Textarea } from '@/components/ui/textarea';
import { RichListBox } from '@/components/ui/rich-listbox';
import { PageHeader } from '@/components/layout/PageHeader';
import { Can } from '@/components/Can';
import { DataTable, type DataTableColumn } from '@/components/DataTable';
import { StatusBadge } from '@/components/ui/status-badge';
import { useReferenceData, toSelectOptions } from '@/hooks/useReferenceData';
import { ProgressBar } from '@/components/progress-bar';
import { Plus, Pencil, Trash2, Building2, FolderKanban, Ban } from 'lucide-react';
import toast from '@/lib/toast';

interface InternalProject {
  id: number;
  name: string;
  description?: string;
  scopeOfWork?: string;
  totalValue: number;
  currency: string;
  status: string;
  progress: number;
  startDate?: string;
  expectedEndDate?: string;
  vendor?: { id: number; name: string };
  project?: { id: number; name: string; publicId?: string; isInternal?: boolean };
  assignedTo?: { id: number; name: string };
}

const NONE = 'none';

export function InternalProjectListPage() {
  const navigate = useNavigate();
  const { data: statusData } = useReferenceData('status_internal_project');
  const internalProjectStatuses = toSelectOptions(statusData);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<InternalProject | null>(null);
  const [startDate, setStartDate] = useState('');
  const [expectedEndDate, setExpectedEndDate] = useState('');
  const [vendorId, setVendorId] = useState(NONE);
  const [projectId, setProjectId] = useState(NONE);
  const queryClient = useQueryClient();

  // Load pickers only when the dialog is open — avoids fetching on page load.
  const { data: vendors = [] } = useQuery({
    queryKey: ['vendors', 'for-internal-project'],
    queryFn: async () => {
      const res = await apiClient.get('/vendors', { params: { limit: 500 } });
      return (res.data.data ?? []) as { id: number; name: string; email?: string | null }[];
    },
    enabled: isCreateOpen,
  });

  const { data: projects = [] } = useQuery({
    queryKey: ['projects', 'for-internal-project'],
    queryFn: async () => {
      const res = await apiClient.get('/projects', { params: { limit: 200 } });
      return (res.data.data ?? []) as { id: number; name: string; status?: string }[];
    },
    enabled: isCreateOpen,
  });

  const { data: rows = [], isLoading } = useQuery({
    queryKey: ['internalProjects', search, statusFilter],
    queryFn: () => {
      const params = new URLSearchParams();
      if (search) params.set('search', search);
      if (statusFilter && statusFilter !== 'all') params.set('status', statusFilter);
      return apiClient.get(`/internal-projects?${params}`).then((r) => r.data.data);
    },
  });

  const createMutation = useMutation({
    mutationFn: (data: any) => apiClient.post('/internal-projects', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['internalProjects'] });
      setIsCreateOpen(false);
      toast.success('Internal project created');
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to create internal project'),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: number; data: any }) => apiClient.put(`/internal-projects/${id}`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['internalProjects'] });
      setIsCreateOpen(false);
      setEditingProject(null);
      toast.success('Internal project updated');
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to update internal project'),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => apiClient.delete(`/internal-projects/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['internalProjects'] });
      toast.success('Internal project deleted');
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed to delete internal project'),
  });

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    const formData = new FormData(e.currentTarget);
    const data = {
      name: formData.get('name'),
      description: formData.get('description') || null,
      scopeOfWork: formData.get('scopeOfWork') || null,
      vendorId: vendorId !== NONE ? parseInt(vendorId) : null,
      projectId: projectId !== NONE ? parseInt(projectId) : null,
      totalValue: parseFloat(formData.get('totalValue') as string) || 0,
      startDate: startDate || null,
      expectedEndDate: expectedEndDate || null,
    };

    if (editingProject) {
      updateMutation.mutate({ id: editingProject.id, data });
    } else {
      createMutation.mutate(data);
    }
  };

  const handleOpenChange = (open: boolean) => {
    setIsCreateOpen(open);
    if (!open) {
      setEditingProject(null);
      setVendorId(NONE);
      setProjectId(NONE);
    } else if (editingProject) {
      setVendorId(editingProject.vendor ? String(editingProject.vendor.id) : NONE);
      setProjectId(editingProject.project ? String(editingProject.project.id) : NONE);
    } else {
      setVendorId(NONE);
      setProjectId(NONE);
    }
  };

  const columns: DataTableColumn<InternalProject>[] = [
    {
      key: 'name',
      header: 'Name',
      accessor: (p) => <span className="font-medium">{p.name}</span>,
      sortValue: (p) => p.name,
      sortable: true,
    },
    {
      key: 'vendor',
      header: 'Vendor',
      accessor: (p) => p.vendor?.name || '-',
      sortValue: (p) => p.vendor?.name ?? '',
      sortable: true,
    },
    {
      key: 'project',
      header: 'Project',
      accessor: (p) => p.project?.name || '-',
    },
    {
      key: 'totalValue',
      header: 'Value',
      accessor: (p) => `${p.currency} ${p.totalValue.toLocaleString()}`,
      sortValue: (p) => p.totalValue,
      sortable: true,
    },
    {
      key: 'progress',
      header: 'Progress',
      accessor: (p) => (
        <div className="flex items-center gap-2">
          <ProgressBar value={p.progress} tone="primary" className="w-16" />
          <span className="text-sm text-muted-foreground">{p.progress}%</span>
        </div>
      ),
      sortValue: (p) => p.progress,
      sortable: true,
    },
    {
      key: 'status',
      header: 'Status',
      accessor: (p) => <StatusBadge domain="internalProject" value={p.status} />,
      sortValue: (p) => p.status,
      sortable: true,
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (p) => (
        <div className="flex gap-1">
          <Button variant="ghost" size="sm" title="Edit" onClick={() => { setEditingProject(p); setIsCreateOpen(true); }}>
            <Pencil className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="sm" title="Delete" onClick={() => deleteMutation.mutate(p.id)}>
            <Trash2 className="h-4 w-4 text-destructive" />
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title="Internal Projects" description="Service-based projects executed by vendors">
        <Can permission="project.record.manage">
          <Button onClick={() => { setEditingProject(null); setIsCreateOpen(true); }}>
            <Plus className="mr-2 h-4 w-4" /> New Internal Project
          </Button>
        </Can>
      </PageHeader>

      <FormDialog
        key={editingProject?.id || 'new'}
        open={isCreateOpen}
        onOpenChange={handleOpenChange}
        title={editingProject ? 'Edit Internal Project' : 'Create Internal Project'}
        description={editingProject ? 'Update project scope, vendor and timelines' : 'Set up a new vendor-executed internal project'}
        maxWidth="lg"
        onSubmit={handleSubmit}
        submitLabel={editingProject ? 'Update' : 'Create'}
        isSubmitting={createMutation.isPending || updateMutation.isPending}
      >
        <div className="grid grid-cols-2 gap-4">
          <div className="col-span-2">
            <Label>Name *</Label>
            <Input name="name" defaultValue={editingProject?.name} required placeholder="e.g. MD Analitic v2.0" />
          </div>
          <div className="col-span-2">
            <Label>Description</Label>
            <Textarea name="description" defaultValue={editingProject?.description} placeholder="Brief description of the project…" />
          </div>
          <div className="col-span-2">
            <Label>Scope of Work</Label>
            <Textarea name="scopeOfWork" defaultValue={editingProject?.scopeOfWork} placeholder="e.g. Requirement Gathering, Development, Testing, QA/QC" />
          </div>
          <div>
            <Label>Vendor</Label>
            <RichListBox
              value={vendorId}
              onChange={setVendorId}
              placeholder="Select a vendor"
              searchPlaceholder="Search vendors…"
              emptyMessage="No vendors found."
              items={[
                { value: NONE, label: 'No vendor selected', icon: Ban },
                ...vendors.map((v) => ({
                  value: String(v.id),
                  label: v.name,
                  description: v.email || undefined,
                  icon: Building2,
                })),
              ]}
            />
          </div>
          <div>
            <Label>Parent Project</Label>
            <RichListBox
              value={projectId}
              onChange={setProjectId}
              placeholder="Link to a parent project (optional)"
              searchPlaceholder="Search projects…"
              emptyMessage="No projects found."
              items={[
                { value: NONE, label: 'No parent project', icon: Ban },
                ...projects.map((p) => ({
                  value: String(p.id),
                  label: p.name,
                  description: p.status,
                  icon: FolderKanban,
                })),
              ]}
            />
          </div>
          <div>
            <Label>Total Value (MYR)</Label>
            <Input name="totalValue" type="number" step="0.01" min="0" defaultValue={editingProject?.totalValue} placeholder="0.00" />
          </div>
          <div>
            <Label>Start Date</Label>
            <DatePicker value={startDate} onChange={setStartDate} placeholder="Select start date" />
          </div>
          <div>
            <Label>Expected End Date</Label>
            <DatePicker value={expectedEndDate} onChange={setExpectedEndDate} placeholder="Select end date" />
          </div>
        </div>
      </FormDialog>

      <DataTable
        columns={columns}
        data={rows}
        loading={isLoading}
        onRowClick={(p) => navigate(`/projects/${p.project?.publicId ?? p.id}`)}
        search={{ value: search, onChange: setSearch, placeholder: 'Search internal projects...' }}
        filters={
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-[160px]"><SelectValue placeholder="All Status" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Status</SelectItem>
              {internalProjectStatuses.map((option) => (
                <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
        emptyTitle="No internal projects found"
      />
    </div>
  );
}
