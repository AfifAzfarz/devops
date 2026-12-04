import { Router, Response, NextFunction } from "express";
import { authenticate } from "../middleware/auth.js";
import { requirePermission } from "../middleware/rbac.js";
import { RequestWithUser } from "../types/index.js";
import prisma from "../config/database.js";

const router = Router();

/**
 * Finance & procurement summary.
 *
 * One read model for the accounting view: what was budgeted, what has been
 * committed (purchase orders and direct purchases), what has actually been
 * paid, and what is still outstanding. Counts of work in flight are included
 * so the page can double as a queue.
 */
router.get(
  "/",
  authenticate,
  requirePermission("procurement.summary.view"),
  async (_req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const [budgets, purchaseOrders, directPurchases, payments, requisitions, rfqs, grns] =
        await Promise.all([
          prisma.budgetItem.findMany({
            where: {
              deletedAt: null,
              status: { in: ["approved", "active", "closed"] },
            },
            select: { allocatedBudget: true, utilizedBudget: true },
          }),
          prisma.purchaseOrder.findMany({
            where: { deletedAt: null },
            select: {
              grandTotal: true,
              status: true,
              requisition: { select: { division: true } },
            },
          }),
          prisma.directPurchase.findMany({
            where: { deletedAt: null },
            select: { grandTotal: true, status: true, division: true },
          }),
          prisma.payment.findMany({
            where: { deletedAt: null },
            select: {
              status: true,
              totalPaid: true,
              amount: true,
              paymentMethod: true,
              paymentDate: true,
              vendor: { select: { name: true } },
            },
          }),
          prisma.requisitionForm.findMany({
            where: { deletedAt: null, isActive: true },
            select: { status: true },
          }),
          prisma.requestForQuotation.findMany({
            where: { deletedAt: null, isActive: true },
            select: { status: true },
          }),
          prisma.goodsReceipt.findMany({
            where: { deletedAt: null, isActive: true },
            select: { status: true },
          }),
        ]);

      const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
      const amountOf = (payment: { totalPaid: unknown; amount: unknown }) =>
        Number(payment.totalPaid ?? payment.amount ?? 0);

      const budgetAllocated = sum(budgets.map((budget) => Number(budget.allocatedBudget)));
      const budgetUtilized = sum(budgets.map((budget) => Number(budget.utilizedBudget)));

      const PO_COMMITTED = ["approved", "partially_received", "fully_received", "completed"];
      const DP_COMMITTED = ["approved", "paid"];

      const committedPO = sum(
        purchaseOrders
          .filter((order) => PO_COMMITTED.includes(order.status))
          .map((order) => Number(order.grandTotal))
      );
      const committedDP = sum(
        directPurchases
          .filter((purchase) => DP_COMMITTED.includes(purchase.status))
          .map((purchase) => Number(purchase.grandTotal))
      );
      const committed = committedPO + committedDP;

      const paidPayments = payments.filter((payment) => payment.status === "paid");
      const pendingPayments = payments.filter((payment) =>
        ["draft", "submitted"].includes(payment.status)
      );
      const paid = sum(paidPayments.map(amountOf));
      const pendingPayment = sum(pendingPayments.map(amountOf));
      const outstanding = Math.max(0, committed - paid);

      // Last six calendar months, newest last.
      const months: { key: string; label: string; paid: number }[] = [];
      const now = new Date();
      for (let index = 5; index >= 0; index -= 1) {
        const date = new Date(now.getFullYear(), now.getMonth() - index, 1);
        const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
        months.push({
          key,
          label: date.toLocaleString("en-MY", { month: "short", year: "numeric" }),
          paid: 0,
        });
      }
      const monthByKey = new Map(months.map((month) => [month.key, month]));
      for (const payment of paidPayments) {
        if (!payment.paymentDate) continue;
        const date = new Date(payment.paymentDate);
        const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
        const bucket = monthByKey.get(key);
        if (bucket) bucket.paid += amountOf(payment);
      }

      const methodTotals = new Map<string, number>();
      for (const payment of paidPayments) {
        const method = payment.paymentMethod || "unspecified";
        methodTotals.set(method, (methodTotals.get(method) ?? 0) + amountOf(payment));
      }

      const departmentTotals = new Map<string, number>();
      for (const order of purchaseOrders) {
        if (!PO_COMMITTED.includes(order.status)) continue;
        const division = order.requisition?.division || "Unassigned";
        departmentTotals.set(
          division,
          (departmentTotals.get(division) ?? 0) + Number(order.grandTotal)
        );
      }
      for (const purchase of directPurchases) {
        if (!DP_COMMITTED.includes(purchase.status)) continue;
        const division = purchase.division || "Unassigned";
        departmentTotals.set(
          division,
          (departmentTotals.get(division) ?? 0) + Number(purchase.grandTotal)
        );
      }

      const vendorTotals = new Map<string, number>();
      for (const payment of paidPayments) {
        const name = payment.vendor?.name;
        if (!name) continue;
        vendorTotals.set(name, (vendorTotals.get(name) ?? 0) + amountOf(payment));
      }

      res.json({
        success: true,
        data: {
          totals: {
            budgetAllocated,
            budgetUtilized,
            budgetAvailable: budgetAllocated - budgetUtilized,
            committed,
            committedPO,
            committedDP,
            paid,
            pendingPayment,
            outstanding,
          },
          pending: {
            requisitions: requisitions.filter((requisition) =>
              ["submitted", "under_review"].includes(requisition.status)
            ).length,
            rfqs: rfqs.filter((rfq) => ["sent", "receiving"].includes(rfq.status)).length,
            purchaseOrders: purchaseOrders.filter(
              (order) => order.status === "submitted"
            ).length,
            payments: pendingPayments.length,
            goodsReceipts: grns.filter((grn) => grn.status === "pending").length,
          },
          monthlyPayments: months,
          paymentByMethod: [...methodTotals]
            .map(([method, total]) => ({ method, total }))
            .sort((a, b) => b.total - a.total),
          committedByDepartment: [...departmentTotals]
            .map(([division, total]) => ({ division, total }))
            .sort((a, b) => b.total - a.total)
            .slice(0, 8),
          topVendors: [...vendorTotals]
            .map(([name, total]) => ({ name, total }))
            .sort((a, b) => b.total - a.total)
            .slice(0, 5),
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

export default router;
