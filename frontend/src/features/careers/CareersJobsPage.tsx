import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BriefcaseBusiness, CalendarDays } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { careersApi } from '@/api/careers';
import { sanitizeRichTextHtml } from '@/lib/sanitizeHtml';

/** The opening name is already the card title. Drop a leading heading that only repeats it. */
function descriptionWithoutTitle(html: string | null, title: string): string {
  const clean = sanitizeRichTextHtml(html);
  const match = clean.match(/^<(h[1-4]|p)>([\s\S]*?)<\/\1>/i);
  if (!match) return clean;
  const text = match[2].replace(/<[^>]+>/g, '').trim();
  if (text.localeCompare(title.trim(), undefined, { sensitivity: 'accent' }) !== 0) return clean;
  return clean.slice(match[0].length).trim();
}

export function CareersJobsPage() {
  const { data: config, isLoading: configLoading } = useQuery({
    queryKey: ['careers-config'],
    queryFn: () => careersApi.config(),
    staleTime: 60_000,
    retry: 1,
  });
  const { data: jobs, isLoading } = useQuery({
    queryKey: ['careers-jobs'],
    queryFn: () => careersApi.listJobs(),
    enabled: !!config?.enabled,
    staleTime: 60_000,
  });

  if (configLoading) return <p className="text-sm text-muted-foreground">Loading open positions…</p>;
  if (!config?.enabled) {
    return (
      <Card className="max-w-lg mx-auto">
        <CardHeader><CardTitle>Careers portal unavailable</CardTitle></CardHeader>
        <CardContent><p className="text-sm text-muted-foreground">Please check back later.</p></CardContent>
      </Card>
    );
  }

  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Open positions</h1>
        <p className="text-sm text-muted-foreground">Find a role that fits and apply directly to our HR team.</p>
      </div>
      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading positions…</p>
      ) : !jobs?.length ? (
        <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">No open positions right now.</CardContent></Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {jobs.map((job) => (
            <Card key={job.publicId} className="flex flex-col">
              <CardHeader>
                <CardTitle className="text-lg">{job.title}</CardTitle>
                <CardDescription className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="inline-flex items-center gap-1"><BriefcaseBusiness className="h-3 w-3" />{job.gradeCode ?? 'Ungraded'} · {job.division}</span>
                  {job.closingDate && (
                    <span className="inline-flex items-center gap-1"><CalendarDays className="h-3 w-3" />Closes {new Date(job.closingDate).toLocaleDateString()}</span>
                  )}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-1 flex-col justify-between gap-4">
                <div
                  className="line-clamp-4 text-sm text-muted-foreground [&_a]:text-primary [&_a]:underline"
                  dangerouslySetInnerHTML={{ __html: descriptionWithoutTitle(job.descriptionHtml, job.title) }}
                />
                <Button asChild className="w-fit"><Link to={`/careers/apply/${job.publicId}`}>Apply now</Link></Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </section>
  );
}
