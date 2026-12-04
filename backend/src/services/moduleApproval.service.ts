import prisma from "../config/database.js";

/**
 * Approval pipelines for the procurement documents that are not requisitions.
 *
 * A policy now names the document it governs (`module`). Matching degrades the
 * same way the requisition engine does: an exact department policy first, then
 * the module's global policy. The amount picks the tier, and the tier decides
 * how many of the ordered approvers must sign off.
 *
 * Returns `null` when no policy exists for the module — callers then fall back
 * to the "first available approver" behaviour, so an unconfigured module still
 * has a queue rather than silently auto-approving.
 */
export async function resolveModuleApprovers(params: {
  module: "purchase-order" | "direct-purchase" | "payment";
  division?: string | null;
  amount: number;
  requesterId: number;
}): Promise<number[] | null> {
  const { module, division, amount, requesterId } = params;

  const policies = await prisma.approvalPolicy.findMany({
    where: { isActive: true, deletedAt: null, module },
    include: {
      tiers: { orderBy: { minAmount: "asc" } },
      assignments: { orderBy: { sortOrder: "asc" } },
    },
  });
  if (policies.length === 0) return null;

  const policy =
    (division ? policies.find((candidate) => candidate.division === division) : undefined) ??
    policies.find((candidate) => !candidate.division) ??
    policies[0];

  const tier =
    policy.tiers.find(
      (candidate) =>
        amount >= Number(candidate.minAmount) && amount <= Number(candidate.maxAmount)
    ) ?? policy.tiers[policy.tiers.length - 1];

  const required = Math.max(1, tier?.requiredApprovals ?? 1);

  // Separation of duties: the person who raises the document never signs it,
  // and the tier still takes the next approvers in order.
  const approvers = policy.assignments
    .map((assignment) => assignment.userId)
    .filter((userId) => userId !== requesterId)
    .slice(0, required);

  return approvers.length > 0 ? approvers : null;
}
