import { useEffect, useState, type FormEvent } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Search,
  Plus,
  FolderKanban,
  Calendar,
  ArrowUpRight,
  X,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { UserAvatar } from '@/components/ui/UserAvatar';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { projectsApi } from '@/api/projects';
import { useAuth } from '@/hooks/useAuth';
import { useReferenceData, toSelectOptions } from '@/hooks/useReferenceData';
import { ProjectForm } from '@/components/projects/ProjectForm';
import {
  cn,
  formatDate,
  getStatusColor,
  getPriorityColor,
  formatStatus,
  truncate,
} from '@/lib/utils';
import type { ProjectFilters, Project } from '@/types';
import toast from '@/lib/toast';

function ProjectCardSkeleton() {
  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between">
          <div className="space-y-2 flex-1">
            <div className="h-5 w-32 skeleton rounded" />
            <div className="h-4 w-48 skeleton rounded" />
          </div>
          <div className="h-6 w-16 skeleton rounded-full" />
        </div>
      </CardHeader>
      <CardContent>
        <div className="space-y-3">
          <div className="h-4 w-full skeleton rounded" />
          <div className="h-4 w-3/4 skeleton rounded" />
          <div className="flex items-center gap-4 pt-2">
            <div className="h-4 w-20 skeleton rounded" />
            <div className="h-4 w-24 skeleton rounded" />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export function ProjectsPage() {
  const queryClient = useQueryClient();
  const { can } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const typeParam = searchParams.get('type');
  // Filters read the same master lists the project form writes against.
  const { data: statusData } = useReferenceData('status_project');
  const projectStatuses = toSelectOptions(statusData);
  const { data: priorityData } = useReferenceData('project_priority');
  const projectPriorities = toSelectOptions(priorityData);
  const [filters, setFilters] = useState<ProjectFilters>({
    search: '',
    status: undefined,
    priority: undefined,
    isInternal: typeParam === 'internal' ? true : typeParam === 'external' ? false : undefined,
  });
  const [searchInput, setSearchInput] = useState('');
  const [showCreateDialog, setShowCreateDialog] = useState(false);

  // Keep the type filter and the URL in step so bookmarks and the retired
  // /internal-projects redirect land on the same view.
  useEffect(() => {
    const wanted = typeParam === 'internal' ? true : typeParam === 'external' ? false : undefined;
    setFilters((current) =>
      current.isInternal === wanted ? current : { ...current, isInternal: wanted }
    );
  }, [typeParam]);

  const changeType = (value: boolean | undefined) => {
    setFilters((current) => ({ ...current, isInternal: value }));
    const params = new URLSearchParams(searchParams);
    if (value === undefined) params.delete('type');
    else params.set('type', value ? 'internal' : 'external');
    setSearchParams(params, { replace: true });
  };

  const { data: projects, isLoading, error } = useQuery({
    queryKey: ['projects', filters],
    queryFn: () => projectsApi.getProjects(filters),
  });

  const createMutation = useMutation({
    mutationFn: (data: Partial<Project>) => projectsApi.createProject(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['projects'] });
      setShowCreateDialog(false);
      toast.success('Project created successfully');
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Failed to create project');
    },
  });

  const handleSearch = (e: FormEvent) => {
    e.preventDefault();
    setFilters({ ...filters, search: searchInput });
  };

  const clearFilters = () => {
    setFilters({ search: '', status: undefined, priority: undefined, mine: false, isInternal: undefined });
    setSearchInput('');
    changeType(undefined);
  };

  const hasActiveFilters =
    filters.search || filters.status || filters.priority || filters.mine || filters.isInternal !== undefined;

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">Projects</h1>
          <p className="text-muted-foreground">
            Manage and monitor your DevOps projects
          </p>
        </div>
        {can('project.record.create') && (
          <Button onClick={() => setShowCreateDialog(true)}>
            <Plus className="mr-2 h-4 w-4" />
            New Project
          </Button>
        )}
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <form onSubmit={handleSearch} className="flex-1 flex gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search projects..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="pl-9"
            />
          </div>
          <Button type="submit" variant="secondary">
            Search
          </Button>
        </form>

        <div className="flex gap-2">
          {/* One list, two kinds. The tag on each card is the only difference. */}
          <Select
            value={
              filters.isInternal === undefined
                ? 'all'
                : filters.isInternal
                  ? 'internal'
                  : 'external'
            }
            onValueChange={(value) =>
              changeType(value === 'all' ? undefined : value === 'internal')
            }
          >
            <SelectTrigger className="w-[140px]" title="Filter by project type">
              <SelectValue placeholder="All types" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All types</SelectItem>
              <SelectItem value="external">External</SelectItem>
              <SelectItem value="internal">Internal</SelectItem>
            </SelectContent>
          </Select>

          <Button
            variant={filters.mine ? 'default' : 'outline'}
            size="sm"
            className="h-9"
            onClick={() => setFilters({ ...filters, mine: !filters.mine })}
            title="Only projects you own or are on the team for"
          >
            My projects
          </Button>

          <Select
            value={filters.status || 'all'}
            onValueChange={(value) =>
              setFilters({
                ...filters,
                status: value === 'all' ? undefined : (value as ProjectFilters['status']),
              })
            }
          >
            <SelectTrigger className="w-[140px]">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Status</SelectItem>
              {projectStatuses.map((option) => (
                <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={filters.priority || 'all'}
            onValueChange={(value) =>
              setFilters({
                ...filters,
                priority: value === 'all' ? undefined : (value as ProjectFilters['priority']),
              })
            }
          >
            <SelectTrigger className="w-[140px]">
              <SelectValue placeholder="Priority" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Priority</SelectItem>
              {projectPriorities.map((option) => (
                <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          {hasActiveFilters && (
            <Button variant="ghost" size="sm" onClick={clearFilters}>
              <X className="mr-1 h-4 w-4" />
              Clear
            </Button>
          )}
        </div>
      </div>

      {/* Projects Grid */}
      {error ? (
        <div className="flex flex-col items-center justify-center py-12">
          <FolderKanban className="h-12 w-12 text-muted-foreground mb-4" />
          <h2 className="text-lg font-semibold">Failed to load projects</h2>
          <p className="text-muted-foreground">Please try refreshing the page.</p>
        </div>
      ) : isLoading ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <ProjectCardSkeleton key={i} />
          ))}
        </div>
      ) : projects?.data?.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12 text-center">
          <FolderKanban className="h-12 w-12 text-muted-foreground mb-4" />
          <h2 className="text-lg font-semibold">No projects found</h2>
          <p className="text-muted-foreground mb-4">
            {hasActiveFilters
              ? 'Try adjusting your filters'
              : 'Get started by creating your first project'}
          </p>
          {!hasActiveFilters && can('project.record.create') && (
            <Button onClick={() => setShowCreateDialog(true)}>
              <Plus className="mr-2 h-4 w-4" />
              Create Project
            </Button>
          )}
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {projects?.data?.map((project) => (
            <Link key={project.id} to={`/projects/${project.publicId ?? project.id}`}>
              <Card
                className={cn(
                  'group relative h-full min-h-[190px] overflow-hidden transition-all duration-500 ease-out hover:-translate-y-1 hover:shadow-xl cursor-pointer',
                  project.logoUrl ? 'border-white/10 bg-card/60 backdrop-blur-sm' : ''
                )}
              >
                {/* Full-height logo on the right; the gradient fades it into the card
                    so the glass content on the left stays legible. */}
                {project.logoUrl && (
                  <>
                    <img
                      src={project.logoUrl}
                      alt=""
                      className="pointer-events-none absolute inset-y-0 right-0 h-full w-[68%] object-cover object-right opacity-75 transition-all duration-700 ease-out group-hover:scale-105 group-hover:opacity-95 select-none"
                      aria-hidden
                    />
                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-card via-card/85 via-40% to-transparent" />
                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-card/50 via-transparent to-card/20" />
                  </>
                )}

                {project.isInternal && (
                  <span className="absolute -right-9 top-4 z-20 rotate-45 bg-amber-500 px-9 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white shadow-sm">
                    Internal
                  </span>
                )}

                {/* Glass panel carries every label on the left half. */}
                {/* The affordance sits at the card's true top-right edge, over
                    the logo, so it reads as "open this whole card". */}
                <ArrowUpRight className="pointer-events-none absolute right-3 top-3 z-20 h-4 w-4 text-foreground/70 opacity-0 drop-shadow transition-all duration-500 group-hover:opacity-100" />

                <div
                  className={cn(
                    'relative z-10 flex h-full flex-col p-5',
                    project.logoUrl && 'max-w-[82%] bg-gradient-to-r from-card/95 via-card/70 to-transparent pr-16 transition-all duration-700 ease-out group-hover:from-card/90 group-hover:via-card/55'
                  )}
                >
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <CardTitle className="text-lg leading-tight drop-shadow-sm">
                        {project.name}
                      </CardTitle>
                      <p className="line-clamp-2 text-sm text-muted-foreground">
                        {truncate(project.description || 'No description', 80)}
                      </p>
                    </div>
                  </div>

                  <div className="mt-auto space-y-3 pt-4">
                    <div className="flex flex-wrap gap-2">
                      <Badge className={cn(getStatusColor(project.status))}>
                        {formatStatus(project.status)}
                      </Badge>
                      <Badge className={cn(getPriorityColor(project.priority))}>
                        {formatStatus(project.priority)}
                      </Badge>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      {project.owner && (
                        <div className="flex items-center gap-1.5">
                          <UserAvatar user={project.owner as any} size="sm" />
                          <span className="max-w-[120px] truncate">{project.owner.name}</span>
                        </div>
                      )}
                      <div className="flex items-center gap-1">
                        <Calendar className="h-3 w-3" />
                        <span>{formatDate(project.createdAt)}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-4 text-xs text-muted-foreground">
                      <span>{project._count?.environments ?? project.environments?.length ?? 0} environments</span>
                      <span>{project._count?.services ?? project.services?.length ?? 0} services</span>
                    </div>
                  </div>
                </div>
              </Card>
            </Link>
          ))}
        </div>
      )}

      {/* Create Project Dialog */}
      <ProjectForm
        open={showCreateDialog}
        onOpenChange={setShowCreateDialog}
        onSubmit={async (data) => {
          await createMutation.mutateAsync(data);
        }}
        onCancel={() => setShowCreateDialog(false)}
        isLoading={createMutation.isPending}
      />
    </div>
  );
}
