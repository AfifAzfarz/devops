import { Award, BadgeCheck, Clock3, GraduationCap } from 'lucide-react';
import { StatCard } from '@/components/stat-card';
import type { DevelopmentSummary } from '@/api/dashboard';
import { formatHours } from './lib';
import { SectionHeading } from './PersonalSection';

/**
 * The viewer's training and certification standing for the year.
 *
 * Four numbers, no chart: a person attends a handful of courses a year, and the
 * question is "am I on track", which a lookup answers better than a plot. The
 * full year/quarter breakdown stays on Digital Me, where the whole record is.
 *
 * Rendered only when the API reports the block visible — that mirrors
 * `hr.development.own`, so a viewer without it never sees an empty shell.
 */
export function DevelopmentSection({ development }: { development: DevelopmentSummary }) {
  // Only the gap between the two totals matters for colour. Zero difference
  // means everything declared has been confirmed, which is not a warning.
  const awaitingApproval = Math.max(0, development.appliedHours - development.approvedHours);
  const hasPending = development.pending > 0;

  return (
    <section className="space-y-4">
      <SectionHeading
        title="Your development"
        description="Training hours and credentials you have declared."
        href="/settings?tab=training"
        linkLabel="Open training"
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label={`Hours approved · ${development.year}`}
          value={formatHours(development.approvedHours)}
          caption={
            awaitingApproval > 0
              ? `${formatHours(awaitingApproval)} still awaiting HR`
              : 'Every hour has been confirmed'
          }
          icon={BadgeCheck}
          iconClassName={
            awaitingApproval > 0 ? 'text-amber-500' : 'text-emerald-600 dark:text-emerald-400'
          }
          valueClassName="text-emerald-600 dark:text-emerald-400"
        />
        <StatCard
          label={`Hours applied · ${development.year}`}
          value={formatHours(development.appliedHours)}
          caption={`${development.trainingsThisYear} course${
            development.trainingsThisYear === 1 ? '' : 's'
          } recorded`}
          icon={Clock3}
          iconClassName="text-muted-foreground"
        />
        <StatCard
          label="Certifications"
          value={development.certifications}
          caption={
            development.expiringSoon > 0
              ? `${development.expiringSoon} expiring within 90 days`
              : development.expired > 0
                ? `${development.expired} expired`
                : 'None expiring soon'
          }
          icon={Award}
          iconClassName={
            development.expiringSoon > 0 ? 'text-amber-500' : 'text-muted-foreground'
          }
          valueClassName={
            development.expiringSoon > 0 ? 'text-amber-600 dark:text-amber-400' : undefined
          }
        />
        <StatCard
          label="Awaiting review"
          value={development.pending}
          caption={
            hasPending
              ? 'HR has not confirmed these yet'
              : 'Nothing pending with HR'
          }
          icon={GraduationCap}
          iconClassName={hasPending ? 'text-amber-500' : 'text-muted-foreground'}
        />
      </div>
    </section>
  );
}
