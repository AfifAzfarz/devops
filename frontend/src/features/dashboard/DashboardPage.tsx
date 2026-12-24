import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PageHeader } from '@/components/layout/PageHeader';
import { dashboardApi } from '@/api/dashboard';
import { useAuth } from '@/hooks/useAuth';
import { PersonalSection } from './sections/PersonalSection';
import { ApprovalsSection } from './sections/ApprovalsSection';
import { DevelopmentSection } from './sections/DevelopmentSection';
import { TeamSection } from './sections/TeamSection';
import { OrgSection } from './sections/OrgSection';
import { AttentionSection } from './sections/AttentionSection';

/**
 * Home dashboard, composed by capability and split into two tabs.
 *
 * Tab 1 — Personal (always the default): the viewer's own hours, tasks and
 * tickets, plus the approval queue when something is waiting, plus the
 * cross-block attention list.
 *
 * Tab 2 — Department: the team-lead and organisation tiers, shown only when
 * the API unlocked at least one of them. A plain contributor never sees the
 * tab at all — there is no empty shell to close.
 *
 * No role-name branching anywhere: the API returns a `visible` map and the UI
 * draws whatever it unlocks.
 */
export function DashboardPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState('personal');
  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ['dashboard-overview'],
    queryFn: () => dashboardApi.getOverview(),
    staleTime: 60_000,
  });

  const overview = data?.data;

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <AlertCircle className="mb-4 h-12 w-12 text-destructive" />
        <h2 className="text-lg font-semibold">Could not load your dashboard</h2>
        <p className="mb-4 text-sm text-muted-foreground">
          The overview request failed. This is usually a session or server issue.
        </p>
        <Button variant="outline" onClick={() => refetch()}>
          <RefreshCw className="mr-2 h-4 w-4" />
          Try again
        </Button>
      </div>
    );
  }

  const hasDepartmentTab = Boolean(
    overview && (overview.visible.team || (overview.visible.org && overview.org))
  );
  const departmentTabLabel = overview?.team?.scopeLabel ?? 'Organisation';

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        size="sm"
        title={greeting(user?.name)}
        description={
          overview
            ? hasDepartmentTab
              ? `Your work, and ${departmentTabLabel.toLowerCase()}`
              : 'Your summary for today'
            : 'Loading your dashboard…'
        }
      >
        <Button
          variant="outline"
          size="sm"
          onClick={() => refetch()}
          disabled={isFetching}
        >
          <RefreshCw className={isFetching ? 'mr-2 h-4 w-4 animate-spin' : 'mr-2 h-4 w-4'} />
          Refresh
        </Button>
      </PageHeader>

      {isLoading || !overview ? (
        <DashboardSkeleton />
      ) : hasDepartmentTab ? (
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList>
            <TabsTrigger value="personal">Personal</TabsTrigger>
            <TabsTrigger value="department">{departmentTabLabel}</TabsTrigger>
          </TabsList>

          <TabsContent value="personal" className="mt-6 space-y-8">
            <PersonalSection personal={overview.personal} />
            {overview.development && <DevelopmentSection development={overview.development} />}
            {overview.approvals && overview.approvals.pending > 0 && (
              <ApprovalsSection approvals={overview.approvals} />
            )}
            <AttentionSection items={overview.attention} />
          </TabsContent>

          <TabsContent value="department" className="mt-6 space-y-8">
            {overview.visible.team && overview.team && <TeamSection team={overview.team} />}
            {overview.org && <OrgSection org={overview.org} />}
            {!overview.visible.team && !overview.org && (
              <p className="py-12 text-center text-sm text-muted-foreground">
                No department data available for your access level.
              </p>
            )}
          </TabsContent>
        </Tabs>
      ) : (
        <div className="space-y-8">
          <PersonalSection personal={overview.personal} />
          {overview.development && <DevelopmentSection development={overview.development} />}
          {overview.approvals && overview.approvals.pending > 0 && (
            <ApprovalsSection approvals={overview.approvals} />
          )}
          <AttentionSection items={overview.attention} />
        </div>
      )}

      {overview && (
        <p className="text-[11px] text-muted-foreground">
          Figures as of{' '}
          {new Date(overview.generatedAt).toLocaleTimeString(undefined, {
            hour: '2-digit',
            minute: '2-digit',
          })}
          . Sections you cannot see are hidden because your access does not include them.
        </p>
      )}
    </div>
  );
}

function greeting(name?: string | null): string {
  const hour = new Date().getHours();
  const part = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const first = (name ?? '').trim().split(/\s+/)[0];
  return first ? `${part}, ${first}` : part;
}

function DashboardSkeleton() {
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[1, 2, 3, 4].map((key) => (
          <Card key={key}>
            <CardContent className="space-y-3 pt-6">
              <div className="h-3 w-24 skeleton rounded" />
              <div className="h-7 w-16 skeleton rounded" />
              <div className="h-3 w-32 skeleton rounded" />
            </CardContent>
          </Card>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardContent className="pt-6">
            <div className="h-48 skeleton rounded-lg" />
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardContent className="space-y-3 pt-6">
            {[1, 2, 3, 4, 5].map((key) => (
              <div key={key} className="h-10 skeleton rounded" />
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
