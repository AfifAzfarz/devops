/**
 * What makes a ticket "external", and which running number series it draws from.
 *
 * Both answers used to be duplicated at every call site — the queue badge
 * derived "external" from `source === "portal" || reportedBy == null`, the
 * detail header had its own copy, and both create paths handed every ticket to
 * the same `ticket` counter. One rule, in one place, so the badge, the list
 * filter and the number a ticket is issued can never disagree about which
 * channel it came from.
 *
 * "External" means no staff user account stands behind the ticket: portal
 * submissions carry `source: "portal"` and no `reportedBy`. It is derived from
 * the record rather than stored as its own flag, so it stays truthful for
 * tickets created before the split.
 */

export const TICKET_INTERNAL_REF_TYPE = "ticket";
export const TICKET_EXTERNAL_REF_TYPE = "ticket_external";

export interface TicketOriginFields {
  source?: string | null;
  reportedBy?: number | null;
}

/** True when the ticket came in through a channel with no staff account. */
export function isExternalTicket(ticket: TicketOriginFields): boolean {
  return ticket.source === "portal" || ticket.reportedBy == null;
}

/**
 * Which reference-number series a new ticket belongs to.
 *
 * The channel is explicit at both create sites (the internal route is behind
 * staff auth, the portal service pins `source: "portal"`), so this reads the
 * source rather than re-deriving from the eventual row — a staff member can
 * file a ticket on an external contact's behalf with `contactEmail` set, and
 * it is still an internal ticket.
 */
export function ticketRefTypeFor(ticket: TicketOriginFields): string {
  return ticket.source === "portal" ? TICKET_EXTERNAL_REF_TYPE : TICKET_INTERNAL_REF_TYPE;
}
