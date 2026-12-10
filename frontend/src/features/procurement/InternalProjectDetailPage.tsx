import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams, Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Building2, FolderKanban, ExternalLink } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Skeleton } from '@/components/ui/skeleton';
import { Badge } from '@/components/ui/badge';
import { StatusBadge } from '@/components/ui/status-badge';
import { PageHeader } from '@/components/layout/PageHeader';
import { KanbanTab } from '@/features/projects/detail/tabs/KanbanTab';
import { TeamTab } from '@/features/projects/detail/tabs/TeamTab';
import { ScopeTab } from '@/features/projects/detail/tabs/ScopeTab';
import { CostingSheetTab } from '@/features/projects/detail/tabs/CostingSheetTab';
import { FinanceTab } from '@/features/projects/detail/tabs/FinanceTab';
import { OverviewTab } from '@/features/projects/detail/tabs/OverviewTab';
import { TimelineTab } from '@/features/projects/detail/tabs/TimelineTab';
import { DocumentsTab } from '@/features/projects/detail/tabs/DocumentsTab';
import { useAuth } from '@/hooks/useAuth';
import apiClient from '@/api/client';

const TAB_KEYS = [
  'overview',
  'timeline',
  'scope',
  'costing-sheet',
  'kanban',
  'team',
  'finances',
  'documents',
] as const;

type TabKey = (typeof TAB_KEYS)[number];

/**
 * Internal project detail — same tab set as a regular project, sourced from
 * the linked Project record the create route auto-provisions. The header shows
 * internal-only context (vendor, parent project) that a regular project lacks.
 */
export function InternalProjectDetailPage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const { can } = useAuth();
  const internalId = Number(id);
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab') as TabKey | null;
  const tab: TabKey = requestedTab && TAB_KEYS.includes(requestedTab) ? requestedTab : 'overview';

  const setTab = (next: string) => {
    const params = new URLSearchParams(searchParams);
    if (next === 'overview') params.delete('tab');
    else params.set('tab', next);
    setSearchParams(params, { replace: true });
  };

  const { data: internal, isLoading: loadingInternal } = useQuery({
    queryKey: ['internal-project', internalId],
    queryFn: () => apiClient.get(`/internal-projects/${internalId}`).then((r) => r.data.data),
    enabled: Number.isInteger(internalId) && internalId > 0,
  });

  const linkedProjectId = internal?.project?.id;
  const { data: project, isLoading: loadingProject } = useQuery({
    queryKey: ['project', linkedProjectId],
    queryFn: () => apiClient.get(`/projects/${linkedProjectId}`).then((r) => r.data.data),
    enabled: !!linkedProjectId,
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['internal-project', internalId] });
    queryClient.invalidateQueries({ queryKey: ['project', linkedProjectId] });
  };

  if (loadingInternal) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (!internal) {
    return (
      <div className="py-16 text-center">
        <p className="text-sm text-muted-foreground">Internal project not found.</p>
        <Link to="/internal-projects" className="mt-2 inline-block text-sm text-primary hover:underline">
          ← Back to internal projects
        </Link>
      </div>
    );
  }

  if (loadingProject || !project) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-4 animate-fade-in">
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            {internal.name}
            <Badge variant="outline" className="text-[10px] uppercase tracking-wide">Internal</Badge>
            <StatusBadge domain="internalProject" value={internal.status} />
          </span>
        }
        description={internal.description || internal.scopeOfWork || undefined}
      >
        <Link to="/internal-projects">
          <button type="button" className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted">
            <ArrowLeft className="h-3.5 w-3.5" /> Back
          </button>
        </Link>
      </PageHeader>

      {/* Internal-only context strip */}
      <div className="flex flex-wrap gap-4 rounded-lg border border-border/50 bg-muted/30 px-4 py-3 text-sm">
        {internal.vendor && (
          <span className="flex items-center gap-1.5">
            <Building2 className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="text-muted-foreground">Vendor:</span>
            <span className="font-medium">{internal.vendor.name}</span>
          </span>
        )}
        {internal.project && (
          <span className="flex items-center gap-1.5">
            <FolderKanban className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="text-muted-foreground">Parent project:</span>
            <Link to={`/projects/${internal.project.id}`} className="font-medium text-primary hover:underline">
              {internal.project.name}
              <ExternalLink className="ml-1 inline h-3 w-3" />
            </Link>
          </span>
        )}
        <span className="flex items-center gap-1.5">
          <span className="text-muted-foreground">Value:</span>
          <span className="font-medium tabular-nums">{internal.currency} {internal.totalValue.toLocaleString()}</span>
        </span>
        {internal.startDate && (
          <span className="text-muted-foreground">
            {new Date(internal.startDate).toLocaleDateString()} → {internal.expectedEndDate ? new Date(internal.expectedEndDate).toLocaleDateString() : '—'}
          </span>
        )}
      </div>

      <Tabs value={tab} onValueChange={setTab} className="space-y-4">
        <TabsList className="flex h-auto w-full flex-nowrap justify-start overflow-x-auto p-1">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="timeline">Timeline</TabsTrigger>
          <TabsTrigger value="scope">Scope</TabsTrigger>
          <TabsTrigger value="costing-sheet">Costing Sheet</TabsTrigger>
          <TabsTrigger value="kanban">Kanban</TabsTrigger>
          <TabsTrigger value="team">Team</TabsTrigger>
          <TabsTrigger value="finances">Finances &amp; Requisitions</TabsTrigger>
          <TabsTrigger value="documents">Documents</TabsTrigger>
        </TabsList>

        <TabsContent value="overview">
          <OverviewTab project={project} />
        </TabsContent>
        <TabsContent value="timeline">
          <TimelineTab projectId={linkedProjectId} project={project} />
        </TabsContent>
        <TabsContent value="scope">
          <ScopeTab project={project} />
        </TabsContent>
        <TabsContent value="costing-sheet">
          <CostingSheetTab project={project} />
        </TabsContent>
        <TabsContent value="kanban">
          <KanbanTab project={project} refetch={refresh} />
        </TabsContent>
        <TabsContent value="team">
          <TeamTab project={project} refetch={refresh} />
        </TabsContent>
        <TabsContent value="finances">
          <FinanceTab project={project} refetch={refresh} />
        </TabsContent>
        <TabsContent value="documents">
          <DocumentsTab
            project={project}
            canEdit={can('project.document.manage')}
            onAdd={() => {}}
            onEdit={() => {}}
            onDelete={() => {}}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
