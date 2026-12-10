import { Badge } from '@/components/ui/badge';
import { formatSlaDuration, resolutionSlaStatus, type SlaStatus } from '@/lib/sla';

/**
 * The resolution-SLA promise at a glance.
 *
 * One component drives every ticket surface — the manage queue, the main
 * helpdesk list, the public portal list — so a ticket that is a minute from
 * breach looks the same everywhere. Closed tickets show whether the deadline
 * was met; open ones count down (`3h left`) or up (`2h over`).
 */
export function SlaIndicator({
  ticket,
  className,
}: {
  ticket: {
    slaResponseAt?: string | null;
    slaResolutionAt?: string | null;
    resolvedAt?: string | null;
    closedAt?: string | null;
    createdAt: string;
  };
  className?: string;
}) {
  const status: SlaStatus = resolutionSlaStatus(ticket);

  if (!status.deadline) {
    return <span className={`text-sm text-muted-foreground ${className ?? ''}`}>—</span>;
  }

  if (status.state === 'met') {
    return (
      <Badge
        variant="outline"
        className={`border-green-300 text-green-700 dark:border-green-700 dark:text-green-400 ${className ?? ''}`}
      >
        Complied
      </Badge>
    );
  }

  if (status.state === 'late') {
    return (
      <Badge
        variant="outline"
        className={`border-red-300 text-red-700 dark:border-red-700 dark:text-red-400 ${className ?? ''}`}
      >
        {formatSlaDuration(status)}
      </Badge>
    );
  }

  // Inside the window: amber once under a day, neutral with more room.
  const soon = status.hoursRemaining <= 24;
  return (
    <span
      className={`text-sm ${soon ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground'} ${className ?? ''}`}
    >
      {formatSlaDuration(status)}
    </span>
  );
}
