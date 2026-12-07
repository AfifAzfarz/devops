/**
 * SLA display helpers for helpdesk tickets.
 *
 * A ticket carries two deadlines, both set when it was raised:
 *
 *   · `slaResponseAt`   — when a first *public* reply was due
 *   · `slaResolutionAt` — when resolution was due
 *
 * Whether a promise was kept is judged from the record, not a stored flag, so
 * the badge on an old ticket stays truthful after the targets in Settings
 * change. All the maths lives here so the queue, the detail page and the
 * external portal read the same ticket the same way.
 */

const HOUR_MS = 3_600_000;

export type SlaState = 'met' | 'due' | 'late';

export interface SlaStatus {
  /** 'met' when the deadline was beaten, 'due' while inside it, 'late' past it. */
  state: SlaState;
  /** Whole hours between now and the deadline (absolute). */
  hoursRemaining: number;
  /** True when the deadline has already passed and the promise is still open. */
  breached: boolean;
  /** The deadline the status was measured against. */
  deadline: string | null;
}

interface TicketSlaFields {
  slaResponseAt?: string | null;
  slaResolutionAt?: string | null;
  resolvedAt?: string | null;
  closedAt?: string | null;
  createdAt: string;
  comments?: { isInternal?: boolean; createdAt: string }[];
}

/** True once a ticket has a resolution (resolved or closed timestamp). */
export function isTicketClosed(ticket: { resolvedAt?: string | null; closedAt?: string | null }): boolean {
  return Boolean(ticket.resolvedAt || ticket.closedAt);
}

/**
 * The first *public* reply, if any. Internal notes do not start the response
 * clock — they are not a reply to the reporter — which matches how the
 * monthly report counts first response.
 */
export function firstResponseAt(
  ticket: Pick<TicketSlaFields, 'comments'>
): Date | null {
  const replies = (ticket.comments ?? [])
    .filter((comment) => !comment.isInternal)
    .map((comment) => new Date(comment.createdAt))
    .sort((a, b) => a.getTime() - b.getTime());
  return replies[0] ?? null;
}

function hoursBetween(from: Date, to: Date): number {
  return Math.abs(to.getTime() - from.getTime()) / HOUR_MS;
}

/**
 * Resolution-SLA status.
 *
 * Resolved tickets are judged against their resolution timestamp; open tickets
 * against the clock. `now` is injectable so tests and server-side callers can
 * pin the moment.
 */
export function resolutionSlaStatus(ticket: TicketSlaFields, now: Date = new Date()): SlaStatus {
  if (!ticket.slaResolutionAt) {
    return { state: 'due', hoursRemaining: 0, breached: false, deadline: null };
  }

  const deadline = new Date(ticket.slaResolutionAt);
  const closed = ticket.resolvedAt ?? ticket.closedAt;

  if (closed) {
    const closedAt = new Date(closed);
    return {
      state: closedAt.getTime() <= deadline.getTime() ? 'met' : 'late',
      hoursRemaining: hoursBetween(closedAt, deadline),
      breached: closedAt.getTime() > deadline.getTime(),
      deadline: ticket.slaResolutionAt,
    };
  }

  const breached = now.getTime() > deadline.getTime();
  return {
    state: breached ? 'late' : 'due',
    hoursRemaining: hoursBetween(now, deadline),
    breached,
    deadline: ticket.slaResolutionAt,
  };
}

/** Response-SLA status: did the first public reply land inside the window? */
export function responseSlaStatus(ticket: TicketSlaFields, now: Date = new Date()): SlaStatus {
  if (!ticket.slaResponseAt) {
    return { state: 'due', hoursRemaining: 0, breached: false, deadline: null };
  }

  const deadline = new Date(ticket.slaResponseAt);
  const repliedAt = firstResponseAt(ticket);

  if (repliedAt) {
    return {
      state: repliedAt.getTime() <= deadline.getTime() ? 'met' : 'late',
      hoursRemaining: hoursBetween(repliedAt, deadline),
      breached: repliedAt.getTime() > deadline.getTime(),
      deadline: ticket.slaResponseAt,
    };
  }

  // No reply yet and the ticket was closed without one — the response promise
  // stays open against the deadline rather than silently counting as met.
  const breached = now.getTime() > deadline.getTime();
  return {
    state: breached ? 'late' : 'due',
    hoursRemaining: hoursBetween(now, deadline),
    breached,
    deadline: ticket.slaResponseAt,
  };
}

/** "3h left", "2h over", "met". Compact enough for a table cell. */
export function formatSlaDuration(status: SlaStatus): string {
  if (status.state === 'met') return 'met';
  const hours = Math.max(1, Math.round(status.hoursRemaining));
  const label = hours >= 48 ? `${Math.round(hours / 24)}d` : `${hours}h`;
  return status.state === 'late' ? `${label} over` : `${label} left`;
}
