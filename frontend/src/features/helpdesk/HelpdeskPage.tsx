import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  Headphones,
  Plus,
  Loader2,
  Eye,
  Clock,
  CheckCircle,
  AlertTriangle,
  MessageSquare,
  Paperclip,
  Star,
  Settings,
  Gauge,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { FormDialog } from '@/components/ui/form-dialog';
import { StatusBadge } from '@/components/ui/status-badge';
import { StatCard } from '@/components/stat-card';
import { PageHeader } from '@/components/layout/PageHeader';
import { DataTable, type DataTableColumn } from '@/components/DataTable';
import apiClient from '@/api/client';
import { useAuth } from '@/hooks/useAuth';
import { useReferenceData, toSelectOptions } from '@/hooks/useReferenceData';
import { useSocket } from '@/hooks/useSocket';
import {
  HelpdeskTicket,
  HelpdeskTicketStatus,
  HelpdeskTicketPriority,
  HelpdeskCategory,
  HelpdeskStats,
  User,
} from '@/types';
import { formatRelativeTime } from '@/lib/utils';
import { SlaIndicator } from '@/components/SlaIndicator';
import toast from '@/lib/toast';
import { can } from '@/lib/roles';

// ── Role Helpers ─────────────────────────────────────────────────────────────

/**
 * Which helpdesk surface to show. Driven by capability, not role name:
 * anyone who can manage tickets org-wide gets the admin view; anyone who can
 * manage within their team gets the engineer view; everyone else sees their
 * own tickets. Assigning `helpdesk.ticket.manage` therefore promotes a user
 * without touching this file.
 */
function getUserRole(user: User | null): 'admin' | 'engineer' | 'viewer' {
  if (can(user, 'helpdesk.ticket.manage', 'all')) return 'admin';
  if (can(user, 'helpdesk.ticket.manage')) return 'engineer';
  return 'viewer';
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function getStatusIcon(status: HelpdeskTicketStatus) {
  switch (status) {
    case 'open':
      return <Clock className="h-3 w-3 mr-1" />;
    case 'in_progress':
      return <Loader2 className="h-3 w-3 mr-1 animate-spin" />;
    case 'awaiting_response':
      return <MessageSquare className="h-3 w-3 mr-1" />;
    case 'resolved':
      return <CheckCircle className="h-3 w-3 mr-1" />;
    case 'closed':
      return <CheckCircle className="h-3 w-3 mr-1" />;
    case 'reopened':
      return <AlertTriangle className="h-3 w-3 mr-1" />;
    default:
      return undefined;
  }
}

function getStatusBadge(status: HelpdeskTicketStatus) {
  return (
    <StatusBadge
      domain="helpdeskStatus"
      value={status}
      icon={getStatusIcon(status)}
      label={status === 'awaiting_response' ? 'Awaiting' : undefined}
    />
  );
}

function getPriorityBadge(priority: HelpdeskTicketPriority) {
  return <StatusBadge domain="helpdeskPriority" value={priority} />;
}

// ── Main Page ───────────────────────────────────────────────────────────────

export function HelpdeskPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const userRole = getUserRole(user);
  const { socket, isConnected } = useSocket();

  // Filter options come from master data so a new ticket state or priority is
  // filterable without a release.
  const { data: statusData } = useReferenceData('status_ticket');
  const ticketStatuses = toSelectOptions(statusData);
  const { data: priorityData } = useReferenceData('ticket_priority');
  const ticketPriorities = toSelectOptions(priorityData);

  useEffect(() => {
    if (socket && isConnected) {
      socket.on('new-ticket', () => {
        queryClient.invalidateQueries({ queryKey: ['helpdesk-tickets'] });
        queryClient.invalidateQueries({ queryKey: ['helpdesk-stats'] });
      });
      return () => {
        socket.off('new-ticket');
      };
    }
  }, [socket, isConnected, queryClient]);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [showCreateDialog, setShowCreateDialog] = useState(false);

  // The API pages this list (20 a page by default). Without a page number the
  // twenty-first ticket a person ever raised was unreachable.
  const [page, setPage] = useState(1);
  const LIMIT = 20;

  /**
   * Narrowing the result set invalidates the page number: page 3 of a list that
   * now has one page is blank, and the user reads that as "no tickets".
   */
  const changeSearch = (value: string) => {
    setSearch(value);
    setPage(1);
  };
  const changeStatus = (value: string) => {
    setStatusFilter(value);
    setPage(1);
  };
  const changePriority = (value: string) => {
    setPriorityFilter(value);
    setPage(1);
  };
  const changeCategory = (value: string) => {
    setCategoryFilter(value);
    setPage(1);
  };

  // Stats
  const { data: statsData } = useQuery({
    queryKey: ['helpdesk-stats'],
    queryFn: async () => {
      const res = await apiClient.get('/helpdesk/stats');
      return res.data.data as HelpdeskStats;
    },
  });

  // Categories
  const { data: categoriesData } = useQuery({
    queryKey: ['helpdesk-categories'],
    queryFn: async () => {
      const res = await apiClient.get('/helpdesk/categories');
      return res.data.data as HelpdeskCategory[];
    },
  });

  // Projects
  const { data: projectsData } = useQuery({
    queryKey: ['helpdesk-projects'],
    queryFn: async () => {
      const res = await apiClient.get('/helpdesk/projects');
      return res.data.data;
    },
  });

  // Tickets
  const { data, isLoading } = useQuery({
    queryKey: ['helpdesk-tickets', search, statusFilter, priorityFilter, categoryFilter, page],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (search) params.append('search', search);
      if (statusFilter !== 'all') params.append('status', statusFilter);
      if (priorityFilter !== 'all') params.append('priority', priorityFilter);
      if (categoryFilter !== 'all') params.append('categoryId', categoryFilter);
      params.append('page', String(page));
      params.append('limit', String(LIMIT));
      const res = await apiClient.get(`/helpdesk/tickets?${params.toString()}`);
      return res.data;
    },
  });

  const createMutation = useMutation({
    mutationFn: async (formData: any) => {
      const res = await apiClient.post('/helpdesk/tickets', formData);
      return res.data;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['helpdesk-tickets'] });
      queryClient.invalidateQueries({ queryKey: ['helpdesk-stats'] });
      setShowCreateDialog(false);
      toast.success('Ticket created');
      navigate(`/helpdesk/${data.data.publicId ?? data.data.id}`);
    },
    onError: (err: any) => {
      // A 400 comes back as { error: "Validation failed", errors: { field: [msg] } },
      // so show the field message rather than the generic headline.
      const errors = err?.response?.data?.errors as Record<string, string[]> | undefined;
      const first = errors && Object.values(errors).flat()[0];
      toast.error(first || err?.response?.data?.error || 'Failed to create ticket');
    },
  });

  const stats: HelpdeskStats = statsData || {
    total: 0, open: 0, inProgress: 0, awaitingResponse: 0,
    resolvedToday: 0, closedToday: 0, myOpenTickets: 0,
    priority: { urgent: 0, high: 0, medium: 0, low: 0 },
    avgSatisfaction: 0, totalRated: 0,
    slaComplied: 0, slaBreached: 0, slaComplianceRate: null,
  };
  const categories: HelpdeskCategory[] = categoriesData || [];
  const projects: { id: number; name: string; slug: string; status: string }[] = projectsData || [];
  const tickets: HelpdeskTicket[] = data?.data || [];
  // The list endpoint pages server-side and reports back how many pages there
  // are; `data.data` alone is just the current slice.
  const meta = data?.meta || { currentPage: 1, lastPage: 1, total: 0 };

  const columns: DataTableColumn<HelpdeskTicket>[] = [
    {
      key: 'ticket',
      header: 'Ticket',
      width: 'w-16',
      className: 'font-mono text-sm text-muted-foreground',
      accessor: (ticket) => ticket.ticketNumber ?? `HD-${String(ticket.id).padStart(4, '0')}`,
    },
    ...(userRole !== 'viewer'
      ? [{
          key: 'origin',
          header: 'Origin',
          render: (ticket: HelpdeskTicket) =>
            ticket.source === 'portal' || ticket.reportedBy == null ? (
              <Badge variant="outline" className="text-purple-600 border-purple-300 dark:text-purple-300 dark:border-purple-700">External</Badge>
            ) : (
              <Badge variant="outline" className="text-muted-foreground">Internal</Badge>
            ),
        }]
      : []),
    {
      key: 'subject',
      header: 'Subject',
      render: (ticket) => (
        <div>
          <div className="font-medium">{ticket.title}</div>
          <div className="text-xs text-muted-foreground flex items-center gap-2">
            <span>{formatRelativeTime(ticket.createdAt)}</span>
            {ticket._count && ticket._count.comments > 0 && (
              <span className="flex items-center gap-1">
                <MessageSquare className="h-3 w-3" />
                {ticket._count.comments}
              </span>
            )}
            {ticket._count && ticket._count.attachments > 0 && (
              <span className="flex items-center gap-1">
                <Paperclip className="h-3 w-3" />
                {ticket._count.attachments}
              </span>
            )}
          </div>
        </div>
      ),
    },
    ...(userRole !== 'viewer'
      ? [{
          key: 'requester',
          header: 'Requester',
          render: (ticket: HelpdeskTicket) => (
            <div>
              <div className="text-sm">
                {ticket.contactName || ticket.reporter?.name || '-'}
              </div>
              {ticket.contactEmail && (
                <div className="text-xs text-muted-foreground">{ticket.contactEmail}</div>
              )}
            </div>
          ),
        }]
      : []),
    {
      key: 'category',
      header: 'Category',
      render: (ticket) =>
        ticket.category ? (
          <Badge
            variant="outline"
          >
            {ticket.category.name}
          </Badge>
        ) : (
          <span className="text-muted-foreground">-</span>
        ),
    },
    {
      key: 'priority',
      header: 'Priority',
      render: (ticket) => getPriorityBadge(ticket.priority),
    },
    {
      key: 'status',
      header: 'Status',
      render: (ticket) => getStatusBadge(ticket.status),
    },
    {
      key: 'sla',
      header: 'SLA',
      render: (ticket) => <SlaIndicator ticket={ticket} />,
    },
    ...(userRole !== 'viewer'
      ? [{
          key: 'assigned',
          header: 'Assigned',
          render: (ticket: HelpdeskTicket) =>
            ticket.assignee ? (
              <div className="flex items-center gap-2">
                <div className="h-6 w-6 rounded-full bg-primary/10 flex items-center justify-center text-xs font-medium">
                  {ticket.assignee.name.charAt(0)}
                </div>
                <span className="text-sm">{ticket.assignee.name}</span>
              </div>
            ) : (
              <span className="text-muted-foreground text-sm">Unassigned</span>
            ),
        }]
      : [{
          key: 'satisfaction',
          header: 'Satisfaction',
          render: (ticket: HelpdeskTicket) =>
            ticket.satisfaction ? (
              <div className="flex items-center gap-0.5">
                {Array.from({ length: ticket.satisfaction }).map((_, i) => (
                  <Star key={i} className="h-3 w-3 fill-yellow-400 text-yellow-400" />
                ))}
              </div>
            ) : (
              <span className="text-muted-foreground text-sm">-</span>
            ),
        }]),
    {
      key: 'view',
      header: '',
      width: 'w-12',
      render: (ticket) => (
        <Button
          variant="ghost"
          size="sm"
          onClick={(e) => {
            e.stopPropagation();
            navigate(`/helpdesk/${ticket.publicId ?? ticket.id}`);
          }}
        >
          <Eye className="h-4 w-4" />
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <PageHeader
        title={userRole === 'viewer' ? 'My Support Tickets' : 'Helpdesk'}
        description={
          userRole === 'viewer'
            ? 'View and manage your support requests'
            : userRole === 'engineer'
            ? 'Manage assigned support tickets'
            : 'Manage support tickets and requests'
        }
      >
        {userRole !== 'admin' && (
          <Button size="sm" onClick={() => setShowCreateDialog(true)}>
            <Plus className="mr-2 h-4 w-4" />
            New Ticket
          </Button>
        )}
        {userRole === 'admin' && (
          <Button size="sm" variant="outline" onClick={() => navigate('/devops/helpdesk')}>
            <Settings className="mr-2 h-4 w-4" />
            Manage Tickets
          </Button>
        )}
      </PageHeader>

      {/* ── KPI row ─────────────────────────────────────────────────────── */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard
          label="Open"
          value={stats.open}
          icon={Clock}
          iconClassName="text-blue-500"
          valueClassName="text-blue-600"
        />
        <StatCard
          label="In Progress"
          value={stats.inProgress}
          icon={Loader2}
          iconClassName="text-yellow-500"
          valueClassName="text-yellow-600"
        />
        <StatCard
          label="Awaiting"
          value={stats.awaitingResponse}
          icon={MessageSquare}
          iconClassName="text-orange-500"
          valueClassName="text-orange-600"
        />
        <StatCard
          label="Resolved Today"
          value={stats.resolvedToday}
          icon={CheckCircle}
          iconClassName="text-green-500"
          valueClassName="text-green-600"
        />
        <StatCard
          label="SLA Complied"
          value={stats.slaComplianceRate == null ? '—' : `${stats.slaComplianceRate}%`}
          caption={
            stats.slaComplianceRate == null
              ? 'No closed tickets yet'
              : `${stats.slaComplied} complied · ${stats.slaBreached} breached`
          }
          icon={Gauge}
          iconClassName={
            stats.slaComplianceRate != null && stats.slaComplianceRate < 80
              ? 'text-amber-500'
              : 'text-green-500'
          }
          valueClassName={
            stats.slaComplianceRate == null
              ? 'text-muted-foreground'
              : stats.slaComplianceRate < 80
                ? 'text-destructive'
                : 'text-green-600'
          }
        />
      </div>

      {/* ── Insight strip: SLA bar · priority mix · satisfaction ────────── */}
      <Card>
        <CardContent className="flex flex-wrap items-center gap-x-8 gap-y-4 px-6 py-4">
          {/* SLA compliance bar */}
          <div className="min-w-[220px] flex-1 space-y-1.5">
            <div className="flex items-baseline justify-between text-xs">
              <span className="font-medium text-muted-foreground">SLA compliance</span>
              <span className="tabular-nums text-muted-foreground">
                {stats.slaComplianceRate == null
                  ? '—'
                  : `${stats.slaComplied} / ${stats.slaComplied + stats.slaBreached}`}
              </span>
            </div>
            <div className="flex h-2 overflow-hidden rounded-full bg-muted">
              {stats.slaComplied + stats.slaBreached > 0 ? (
                <>
                  <div
                    className="h-full bg-green-500"
                    style={{ width: `${(stats.slaComplied / (stats.slaComplied + stats.slaBreached)) * 100}%` }}
                  />
                  <div
                    className="h-full bg-red-500"
                    style={{ width: `${(stats.slaBreached / (stats.slaComplied + stats.slaBreached)) * 100}%` }}
                  />
                </>
              ) : (
                <div className="h-full w-full bg-muted" />
              )}
            </div>
            <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-green-500" /> Complied
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-red-500" /> Breached
              </span>
            </div>
          </div>

          <div className="hidden h-10 w-px bg-border/50 lg:block" />

          {/* Priority mix */}
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">Priority mix</p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              {[
                { label: 'Urgent', count: stats.priority.urgent, dot: 'bg-red-600' },
                { label: 'High', count: stats.priority.high, dot: 'bg-red-400' },
                { label: 'Medium', count: stats.priority.medium, dot: 'bg-yellow-400' },
                { label: 'Low', count: stats.priority.low, dot: 'bg-green-400' },
              ].map((p) => (
                <span key={p.label} className="inline-flex items-center gap-1.5">
                  <span className={`h-2 w-2 rounded-full ${p.dot}`} />
                  <span className="text-muted-foreground">{p.label}</span>
                  <span className="font-semibold tabular-nums">{p.count}</span>
                </span>
              ))}
            </div>
          </div>

          <div className="hidden h-10 w-px bg-border/50 lg:block" />

          {/* Satisfaction */}
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">Satisfaction</p>
            <p className="flex items-center gap-1.5 text-sm">
              <Star className="h-4 w-4 fill-yellow-400 text-yellow-400" />
              <span className="font-semibold tabular-nums">
                {stats.avgSatisfaction > 0 ? stats.avgSatisfaction.toFixed(1) : '—'}
              </span>
              <span className="text-muted-foreground">/ 5</span>
              {stats.totalRated > 0 && (
                <span className="text-xs text-muted-foreground">({stats.totalRated} rated)</span>
              )}
            </p>
          </div>
        </CardContent>
      </Card>

      <DataTable
        columns={columns}
        data={tickets}
        loading={isLoading}
        loadingRows={5}
        onRowClick={(ticket) => navigate(`/helpdesk/${ticket.publicId ?? ticket.id}`)}
        search={{
          value: search,
          onChange: changeSearch,
          placeholder: 'Search tickets...',
        }}
        filters={
          <>
            <Select value={statusFilter} onValueChange={changeStatus}>
              <SelectTrigger className="w-full sm:w-[150px]">
                <SelectValue placeholder="All Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Status</SelectItem>
                {ticketStatuses.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.value === 'awaiting_response' ? 'Awaiting' : option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={priorityFilter} onValueChange={changePriority}>
              <SelectTrigger className="w-full sm:w-[150px]">
                <SelectValue placeholder="All Priority" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Priority</SelectItem>
                {ticketPriorities.map((option) => (
                  <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={categoryFilter} onValueChange={changeCategory}>
              <SelectTrigger className="w-full sm:w-[180px]">
                <SelectValue placeholder="All Categories" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Categories</SelectItem>
                {categories.map((cat) => (
                  <SelectItem key={cat.id} value={String(cat.id)}>
                    {cat.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        }
        emptyIcon={Headphones}
        emptyTitle="No tickets found"
        pagination={{
          page: meta.currentPage,
          totalPages: meta.lastPage,
          onPageChange: setPage,
          totalItems: meta.total,
          itemsPerPage: LIMIT,
        }}
      />

      {/* Create Dialog */}
      {showCreateDialog && (
        <CreateTicketDialog
          categories={categories}
          projects={projects}
          onSubmit={(data) => createMutation.mutate(data)}
          onClose={() => setShowCreateDialog(false)}
          isSubmitting={createMutation.isPending}
        />
      )}
    </div>
  );
}

// ── Create Ticket Dialog ────────────────────────────────────────────────────

function CreateTicketDialog({
  categories,
  projects,
  onSubmit,
  onClose,
  isSubmitting,
}: {
  categories: HelpdeskCategory[];
  projects: { id: number; name: string; slug: string; status: string }[];
  onSubmit: (data: any) => void;
  onClose: () => void;
  isSubmitting: boolean;
}) {
  const { user } = useAuth();
  // Priority and source are master data, the same lists the API accepts.
  const { data: priorityData } = useReferenceData('ticket_priority');
  const priorities = toSelectOptions(priorityData) as { value: HelpdeskTicketPriority; label: string }[];
  const [form, setForm] = useState({
    title: '',
    description: '',
    priority: 'medium' as HelpdeskTicketPriority,
    categoryId: null as number | null,
    projectId: null as number | null,
    source: 'web',
    contactName: user?.name || '',
    contactEmail: user?.email || '',
    contactPhone: '',
  });

  const handleSubmit = () => {
    if (!form.title.trim()) {
      toast.error('Title is required');
      return;
    }
    onSubmit({
      ...form,
      categoryId: form.categoryId || null,
      projectId: form.projectId || null,
    });
  };

  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title="Create New Ticket"
      description="Submit a new support request"
      maxWidth="lg"
      onSubmit={handleSubmit}
      submitLabel="Create Ticket"
      isSubmitting={isSubmitting}
    >
      <div className="space-y-2">
        <Label className='dark:text-gray-400 text-gray-800'>Title *</Label>
        <Input
          value={form.title}
          onChange={(e) => setForm({ ...form, title: e.target.value })}
          placeholder="Brief description of the issue"
        />
      </div>

      <div className="space-y-2">
        <Label className='dark:text-gray-400 text-gray-800'>Description</Label>
        <Textarea
          value={form.description}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
          placeholder="Detailed description of the issue..."
          rows={4}
        />
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label className='dark:text-gray-400 text-gray-800'>Priority</Label>
          <Select value={form.priority} onValueChange={(v: HelpdeskTicketPriority) => setForm({ ...form, priority: v })}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {priorities.map((option) => (
                <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label className='dark:text-gray-400 text-gray-800'>Category</Label>
          <Select
            value={form.categoryId ? String(form.categoryId) : 'none'}
            onValueChange={(v) => setForm({ ...form, categoryId: v === 'none' ? null : Number(v) })}
          >
            <SelectTrigger>
              <SelectValue placeholder="Select category" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">No category</SelectItem>
              {categories.map((cat) => (
                <SelectItem key={cat.id} value={String(cat.id)}>
                  {cat.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="space-y-2">
        <Label className='dark:text-gray-400 text-gray-800'>Related Project</Label>
        <Select
          value={form.projectId ? String(form.projectId) : 'none'}
          onValueChange={(v) => setForm({ ...form, projectId: v === 'none' ? null : Number(v) })}
        >
          <SelectTrigger>
            <SelectValue placeholder="Select project (optional)" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">No project</SelectItem>
            {projects.map((proj) => (
              <SelectItem key={proj.id} value={String(proj.id)}>
                {proj.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          Select a project to auto-assign a DevOps engineer from the project team
        </p>
      </div>

      {/* <div className="space-y-2">
        <Label className='dark:text-gray-400 text-gray-800'>Source</Label>
        <Select value={form.source} onValueChange={(v) => setForm({ ...form, source: v })}>
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {sources.map((option) => (
              <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div> */}

      {/* <div className="border-t border-gray-200 dark:border-gray-600 pt-4">
        <Label className="font-semibold">Contact Information</Label>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label className='dark:text-gray-400 text-gray-800'>Contact Name</Label>
          <Input
            value={form.contactName}
            onChange={(e) => setForm({ ...form, contactName: e.target.value })}
            placeholder="Name"
          />
        </div>
        <div className="space-y-2">
          <Label className='dark:text-gray-400 text-gray-800'>Contact Email</Label>
          <Input
            type="email"
            value={form.contactEmail}
            onChange={(e) => setForm({ ...form, contactEmail: e.target.value })}
            placeholder="email@example.com"
          />
        </div>
      </div>

      <div className="space-y-2">
        <Label className='dark:text-gray-400 text-gray-800'>Contact Phone</Label>
        <Input
          value={form.contactPhone}
          onChange={(e) => setForm({ ...form, contactPhone: e.target.value })}
          placeholder="Phone number"
        />
      </div> */}
    </FormDialog>
  );
}
