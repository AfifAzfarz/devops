import prisma from "../config/database.js";
import { generateReferenceNumber } from "../lib/numberGenerator.js";
import { logActivity } from "../middleware/activity.js";

/**
 * Turn an approved requisition into its sourcing document.
 *
 * `sourcingMethod` is chosen on the requisition:
 * - `rfq` → a draft RFQ is created, with the requisition items copied in.
 *   Procurement then selects vendors and sends it.
 * - `direct_purchase` → a quote-backed Direct Purchase record is created in
 *   `approved` state. The requisition's own approval is the approval gate; the
 *   budget was already incremented there, so this must not increment it again.
 *
 * Idempotent: re-running approval logic never creates a second RFQ or DP.
 */
export async function routeApprovedRequisition(requisitionId: number): Promise<void> {
  try {
    const requisition = await prisma.requisitionForm.findFirst({
      where: { id: requisitionId, deletedAt: null },
      include: {
        items: { where: { isActive: true, deletedAt: null }, orderBy: { id: "asc" } },
        budgetItem: { select: { id: true, currency: true } },
      },
    });
    if (!requisition) return;

    const metadata = (requisition.metadata as any) ?? {};
    const attachments = Array.isArray(metadata.attachments) ? metadata.attachments : [];
    const reference = requisition.referenceNumber ?? `#${requisition.id}`;

    if (requisition.sourcingMethod === "direct_purchase") {
      const existing = await prisma.directPurchase.findFirst({
        where: { requisitionId: requisition.id, deletedAt: null },
        select: { id: true },
      });
      if (existing) return;

      const description =
        requisition.purpose ||
        requisition.items
          .map((item) => item.description)
          .filter(Boolean)
          .slice(0, 3)
          .join(", ") ||
        `Direct purchase for ${reference}`;

      const purchase = await prisma.directPurchase.create({
        data: {
          referenceNumber: await generateReferenceNumber("dp"),
          requisitionId: requisition.id,
          vendorId: requisition.sourcingVendorId,
          projectId: requisition.projectId,
          budgetItemId: requisition.budgetItemId,
          description: description.slice(0, 2000),
          amount: requisition.totalEstimatedCost,
          taxAmount: 0,
          grandTotal: requisition.totalEstimatedCost,
          currency: requisition.budgetItem?.currency || "MYR",
          // The requisition approval is the approval gate. Create the DP ready
          // for payment; its approval must not increment the budget again.
          status: "approved",
          requestedById: requisition.createdByUserId,
          metadata: {
            source: "requisition",
            requisitionReference: requisition.referenceNumber,
            quotations: attachments,
          },
        },
      });

      await logActivity({
        description: `Direct purchase ${purchase.referenceNumber} created from requisition ${reference}`,
        subjectType: "DirectPurchase",
        subjectId: purchase.id,
        event: "created",
        causerId: requisition.createdByUserId ?? undefined,
        properties: { attributes: { requisitionId: requisition.id } },
      });
      return;
    }

    const existingRfq = await prisma.requestForQuotation.findFirst({
      where: { requisitionId: requisition.id, deletedAt: null },
      select: { id: true },
    });
    if (existingRfq) return;

    const title = `RFQ for ${reference} — ${
      requisition.purpose || requisition.items[0]?.description || "Requisition"
    }`.slice(0, 255);

    const rfq = await prisma.requestForQuotation.create({
      data: {
        requisitionId: requisition.id,
        rfqNumber: await generateReferenceNumber("rfq"),
        title,
        description: requisition.purpose,
        type: requisition.procurementType === "service" ? "service" : "material",
        status: "draft",
        metadata: { source: "requisition", sourcingMethod: "rfq" },
        items: {
          create: requisition.items.map((item) => ({
            description: item.description,
            specification: item.specification,
            qty: item.qty,
            uom: item.uom,
          })),
        },
      },
    });

    await logActivity({
      description: `Draft RFQ ${rfq.rfqNumber} created from requisition ${reference}`,
      subjectType: "RequestForQuotation",
      subjectId: rfq.id,
      event: "created",
      causerId: requisition.createdByUserId ?? undefined,
      properties: { attributes: { requisitionId: requisition.id } },
    });
  } catch (error) {
    // Approval already committed. A routing failure must not undo it.
    console.error("[procurementRouting] could not route approved requisition", error);
  }
}
