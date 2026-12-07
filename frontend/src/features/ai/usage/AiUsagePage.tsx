import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Gauge, Loader2, Pencil, Save, X } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAuth } from '@/hooks/useAuth';
import { can } from '@/lib/roles';
import toast from '@/lib/toast';
import { aiApi, aiKbApi, type AiQuota } from '../api/ai';

/**
 * AI usage — the owner's window onto GPU load and spend.
 *
 * The per-user table is the counterpart to server-side quota enforcement:
 * every chat counts against `ai_usage_logs`, and editing a row here changes
 * the limit the next request is checked against (no restart required).
 */

interface LimitDraft {
  userId: number;
  hourly: string;
  daily: string;
}

export function AiUsagePage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const canEditLimits = can(user, 'ai.access.manage');
  const [draft, setDraft] = useState<LimitDraft | null>(null);

  const { data: rows = [], isLoading } = useQuery({
    queryKey: ['ai-usage'],
    queryFn: aiKbApi.usage,
  });

  const { data: mine } = useQuery({
    queryKey: ['ai-usage-mine'],
    queryFn: aiApi.myUsage,
  });

  const saveLimits = useMutation({
    mutationFn: (input: LimitDraft) =>
      aiKbApi.setLimits(
        input.userId,
        Number(input.hourly) || null,
        Number(input.daily) || null
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['ai-usage'] });
      setDraft(null);
      toast.success('Limits updated');
    },
    onError: () => toast.error('Could not update the limits'),
  });

  const quota: AiQuota | undefined = mine?.quota;

  return (
    <div className="animate-fade-in space-y-4">
      <PageHeader
        title="AI Usage"
        description="Messages and tokens against each user's limit. Limits apply on the next request — no restart needed."
        icon={Gauge}
      />

      {quota && (
        <Card>
          <CardContent className="grid gap-4 p-4 sm:grid-cols-3">
            <div>
              <p className="text-xs text-muted-foreground">Your messages this hour</p>
              <p className="text-2xl font-semibold tabular-nums">
                {quota.requestsLastHour} <span className="text-sm text-muted-foreground">/ {quota.hourlyLimit}</span>
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Your tokens today</p>
              <p className="text-2xl font-semibold tabular-nums">
                {quota.tokensToday.toLocaleString()}{' '}
                <span className="text-sm text-muted-foreground">/ {quota.dailyTokenLimit.toLocaleString()}</span>
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Your lifetime model calls</p>
              <p className="text-2xl font-semibold tabular-nums">
                {(mine?.totals ?? []).reduce((sum, row) => sum + row._count._all, 0)}
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      <Card className="overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">User</TableHead>
              <TableHead>Messages (1h)</TableHead>
              <TableHead>Tokens (today)</TableHead>
              <TableHead>Hourly limit</TableHead>
              <TableHead>Daily token limit</TableHead>
              {canEditLimits && <TableHead className="text-right pr-4">Actions</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow>
                <TableCell colSpan={6} className="p-8 text-center">
                  <Loader2 className="mx-auto h-5 w-5 animate-spin" />
                </TableCell>
              </TableRow>
            ) : (
              rows.map((row) => {
                const editing = draft?.userId === row.id;
                return (
                  <TableRow key={row.id}>
                    <TableCell className="pl-4">
                      <span className="block text-sm font-medium">{row.name}</span>
                      <span className="block text-xs text-muted-foreground">{row.email}</span>
                    </TableCell>
                    <TableCell className="tabular-nums text-sm">
                      {row.requestsLastHour}
                      {row.aiHourlyLimit && row.requestsLastHour >= row.aiHourlyLimit && (
                        <Badge variant="outline" className="ml-2 border-red-300 text-red-600 text-[10px]">limit reached</Badge>
                      )}
                    </TableCell>
                    <TableCell className="tabular-nums text-sm">{row.tokensToday.toLocaleString()}</TableCell>
                    <TableCell>
                      {editing ? (
                        <Input
                          type="number"
                          min={1}
                          value={draft.hourly}
                          onChange={(e) => setDraft((draft) => ({ ...draft!, hourly: e.target.value }))}
                          className="h-8 w-28"
                          placeholder={String(row.aiHourlyLimit ?? 'default')}
                        />
                      ) : (
                        <span className="text-sm text-muted-foreground">
                          {row.aiHourlyLimit ?? <span className="italic">platform default</span>}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      {editing ? (
                        <Input
                          type="number"
                          min={1}
                          value={draft.daily}
                          onChange={(e) => setDraft((draft) => ({ ...draft!, daily: e.target.value }))}
                          className="h-8 w-32"
                          placeholder={String(row.aiDailyTokenLimit ?? 'default')}
                        />
                      ) : (
                        <span className="text-sm text-muted-foreground">
                          {row.aiDailyTokenLimit?.toLocaleString() ?? <span className="italic">platform default</span>}
                        </span>
                      )}
                    </TableCell>
                    {canEditLimits && (
                      <TableCell className="text-right pr-4">
                        {editing ? (
                          <div className="flex justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              title="Save limits"
                              disabled={saveLimits.isPending}
                              onClick={() => draft && saveLimits.mutate(draft)}
                            >
                              <Save className="h-4 w-4 text-green-600" />
                            </Button>
                            <Button variant="ghost" size="sm" title="Cancel" onClick={() => setDraft(null)}>
                              <X className="h-4 w-4" />
                            </Button>
                          </div>
                        ) : (
                          <Button
                            variant="ghost"
                            size="sm"
                            title="Edit this user's limits"
                            onClick={() =>
                              setDraft({
                                userId: row.id,
                                hourly: row.aiHourlyLimit ? String(row.aiHourlyLimit) : '',
                                daily: row.aiDailyTokenLimit ? String(row.aiDailyTokenLimit) : '',
                              })
                            }
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}
