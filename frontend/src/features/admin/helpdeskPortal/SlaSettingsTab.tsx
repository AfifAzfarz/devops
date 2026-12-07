import { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Gauge, Loader2, RotateCcw, Clock, CheckCircle } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import toast from '@/lib/toast';
import apiClient from '@/api/client';
import { errMessage } from '@/lib/errors';

/**
 * Helpdesk SLA targets.
 *
 * One row per priority from master data (`ticket_priority`), each holding the
 * two promises the helpdesk makes: hours until first response, and hours until
 * resolution. The ticket-create paths read these when they issue a deadline, so
 * a change here applies to every channel — internal staff tickets and the
 * external portal both go through the same helper.
 *
 * The save is a full replace: every priority on the board is submitted, so a
 * removed priority cannot leave a stale target behind. The server clamps and
 * validates; this page shows the numbers it read back.
 */

interface SlaPriority {
  value: string;
  label: string;
  responseHours: number;
  resolutionHours: number;
}

interface SlaMatrix {
  priorities: SlaPriority[];
  configured: boolean;
}

/** What the server falls back to when nothing has been saved. */
const DEFAULTS: Record<string, { responseHours: number; resolutionHours: number }> = {
  urgent: { responseHours: 1, resolutionHours: 4 },
  high: { responseHours: 2, resolutionHours: 8 },
  medium: { responseHours: 4, resolutionHours: 24 },
  low: { responseHours: 8, resolutionHours: 48 },
};

function defaultFor(priority: string) {
  return DEFAULTS[priority] ?? DEFAULTS.medium;
}

/** "4" → "4h"; "1.5" stays as written; blank is treated as the default. */
function formatHours(hours: number): string {
  if (!Number.isFinite(hours)) return '—';
  if (hours >= 48 && hours % 24 === 0) return `${hours / 24} days`;
  return `${hours}h`;
}

export function SlaSettingsTab() {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Record<string, { responseHours: string; resolutionHours: string }>>({});
  const [loaded, setLoaded] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['helpdesk-sla'],
    queryFn: async () => {
      const res = await apiClient.get('/settings/helpdesk-sla');
      return res.data.data as SlaMatrix;
    },
  });

  // Seed the editable draft from the server matrix once. Inputs are strings so
  // a half-typed number ("1.") does not get coerced to NaN and lost.
  useEffect(() => {
    if (!data || loaded) return;
    const next: Record<string, { responseHours: string; resolutionHours: string }> = {};
    for (const row of data.priorities) {
      next[row.value] = {
        responseHours: String(row.responseHours),
        resolutionHours: String(row.resolutionHours),
      };
    }
    setDraft(next);
    setLoaded(true);
  }, [data, loaded]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const priorities = Object.fromEntries(
        (data?.priorities ?? []).map((row) => {
          const entry = draft[row.value] ?? {};
          const fallback = defaultFor(row.value);
          return [
            row.value,
            {
              responseHours: Number(entry.responseHours) || fallback.responseHours,
              resolutionHours: Number(entry.resolutionHours) || fallback.resolutionHours,
            },
          ];
        })
      );
      const res = await apiClient.put('/settings/helpdesk-sla', priorities);
      return res.data.data as SlaMatrix;
    },
    onSuccess: (matrix) => {
      queryClient.setQueryData(['helpdesk-sla'], matrix);
      // New tickets will read the new targets; a cached list still shows the
      // deadlines issued under the old ones, which is correct — it is history.
      queryClient.invalidateQueries({ queryKey: ['helpdesk-tickets'] });
      queryClient.invalidateQueries({ queryKey: ['helpdesk-tickets-manage'] });
      toast.success('SLA targets saved');
    },
    onError: (err: unknown) => toast.error(errMessage(err, 'Failed to save SLA targets')),
  });

  const resetRow = (priority: string) => {
    const fallback = defaultFor(priority);
    setDraft((current) => ({
      ...current,
      [priority]: {
        responseHours: String(fallback.responseHours),
        resolutionHours: String(fallback.resolutionHours),
      },
    }));
  };

  const clearAll = () => {
    const next: Record<string, { responseHours: string; resolutionHours: string }> = {};
    for (const row of data?.priorities ?? []) {
      const fallback = defaultFor(row.value);
      next[row.value] = {
        responseHours: String(fallback.responseHours),
        resolutionHours: String(fallback.resolutionHours),
      };
    }
    setDraft(next);
  };

  if (isLoading) {
    return (
      <Card>
        <CardContent className="p-6 space-y-3">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </CardContent>
      </Card>
    );
  }

  const priorities = data?.priorities ?? [];

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Gauge className="h-4 w-4" />
            Service levels
          </CardTitle>
          <CardDescription>
            How long the helpdesk promises to take for each priority. The two
            deadlines are fixed when a ticket is raised, so changing a target
            applies to new tickets — existing tickets keep the promise they were
            given.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Priority</TableHead>
                <TableHead>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5" /> Response (hours)
                  </span>
                </TableHead>
                <TableHead>
                  <span className="inline-flex items-center gap-1">
                    <CheckCircle className="h-3.5 w-3.5" /> Resolution (hours)
                  </span>
                </TableHead>
                <TableHead>Promises</TableHead>
                <TableHead className="text-right pr-4">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {priorities.map((row) => {
                const entry = draft[row.value] ?? {
                  responseHours: String(row.responseHours),
                  resolutionHours: String(row.resolutionHours),
                };
                const isDefault =
                  Number(entry.responseHours) === defaultFor(row.value).responseHours &&
                  Number(entry.resolutionHours) === defaultFor(row.value).resolutionHours;

                return (
                  <TableRow key={row.value}>
                    <TableCell className="pl-5">
                      <span className="font-medium text-foreground dark:text-gray-200">{row.label}</span>
                      <span className="block text-xs text-muted-foreground font-mono">{row.value}</span>
                    </TableCell>
                    <TableCell>
                      <Input
                        type="number"
                        min={1}
                        max={336}
                        step={1}
                        value={entry.responseHours}
                        onChange={(e) =>
                          setDraft((current) => ({
                            ...current,
                            [row.value]: { ...entry, responseHours: e.target.value },
                          }))
                        }
                        placeholder={String(defaultFor(row.value).responseHours)}
                        className="w-24 tabular-nums"
                      />
                    </TableCell>
                    <TableCell>
                      <Input
                        type="number"
                        min={1}
                        max={336}
                        step={1}
                        value={entry.resolutionHours}
                        onChange={(e) =>
                          setDraft((current) => ({
                            ...current,
                            [row.value]: { ...entry, resolutionHours: e.target.value },
                          }))
                        }
                        placeholder={String(defaultFor(row.value).resolutionHours)}
                        className="w-24 tabular-nums"
                      />
                    </TableCell>
                    <TableCell>
                      <Badge variant="secondary" className="font-normal">
                        First reply in {formatHours(Number(entry.responseHours) || 0)} · resolved in{' '}
                        {formatHours(Number(entry.resolutionHours) || 0)}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right pr-4">
                      <Button
                        variant="ghost"
                        size="sm"
                        title="Reset this priority to the built-in targets"
                        onClick={() => resetRow(row.value)}
                        disabled={isDefault}
                      >
                        <RotateCcw className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-muted-foreground">
          {data?.configured ? (
            <>Saved targets are in use.</>
          ) : (
            <>
              No custom targets saved yet — the built-in defaults above are in
              effect. Saving writes them as explicit settings.
            </>
          )}
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={clearAll} disabled={saveMutation.isPending}>
            <RotateCcw className="mr-2 h-4 w-4" />
            Reset all to defaults
          </Button>
          <Button onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending}>
            {saveMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Save SLA targets
          </Button>
        </div>
      </div>
    </div>
  );
}
