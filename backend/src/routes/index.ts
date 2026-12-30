import { Router } from "express";
import authRoutes from "./auth.routes.js";
import mobileRoutes from "./mobile/index.routes.js";
import dashboardRoutes from "./dashboard.routes.js";
import projectRoutes from "./project.routes.js";
import infrastructureRoutes from "./infrastructure.routes.js";
import profileRoutes from "./profile.routes.js";
import incidentRoutes from "./incident.routes.js";
import deploymentRoutes from "./deployment.routes.js";
import activityRoutes from "./activity.routes.js";
import adminRoutes from "./admin.routes.js";
import orgRoutes from "./org.routes.js";
import grafanaRoutes from "./grafana.routes.js";
import settingsRoutes from "./settings.routes.js";
import credentialRoutes from "./credential.routes.js";
import sslRoutes from "./ssl.routes.js";
import npmRoutes from "./npm.routes.js";
import domainRoutes from "./domain.routes.js";
import serviceRoutes from "./service.routes.js";
import documentRoutes from "./document.routes.js";
import uploadRoutes from "./upload.routes.js";
import notificationRoutes from "./notification.routes.js";
import budgetRoutes from "./budget.routes.js";
import requisitionRoutes from "./requisition.routes.js";
import helpdeskRoutes from "./helpdesk.routes.js";
import helpdeskPortalRoutes from "./helpdesk.public.routes.js";
import careersPublicRoutes from "./careersPublic.routes.js";
import hiringRoutes from "./hiring.routes.js";
import vendorPortalRoutes from "./vendorPortal.routes.js";
import brandingRoutes from "./branding.routes.js";
import taskRoutes from "./task.routes.js";
import timesheetRoutes from "./timesheet.routes.js";
import referenceRoutes from "./reference.routes.js";
import vendorRoutes from "./vendor.routes.js";
import rfqRoutes from "./rfq.routes.js";
import purchaseOrderRoutes from "./purchaseOrder.routes.js";
import directPurchaseRoutes from "./directPurchase.routes.js";
import goodsReceiptRoutes from "./goodsReceipt.routes.js";
import assetRoutes from "./asset.routes.js";
import paymentRoutes from "./payment.routes.js";
import internalProjectRoutes from "./internalProject.routes.js";
import microsoftRoutes from "./microsoft.routes.js";
import accessRoutes from "./access.routes.js";
import teamRoutes from "./team.routes.js";
import approvalsRoutes from "./approvals.routes.js";
import scopeRoutes from "./scope.routes.js";
import costingRoutes from "./costing.routes.js";
import procurementSummaryRoutes from "./procurementSummary.routes.js";
import aiRoutes from "./ai.routes.js";
import aiKbRoutes from "./aiKb.routes.js";
import developmentRoutes from "./development.routes.js";

const router = Router();

router.use("/auth", authRoutes);
router.use("/mobile", mobileRoutes);
router.use("/dashboard", dashboardRoutes);
router.use("/projects", projectRoutes);
router.use("/infrastructure", infrastructureRoutes);
router.use("/profile", profileRoutes);
router.use("/incidents", incidentRoutes);
router.use("/deployments", deploymentRoutes);
router.use("/activity-log", activityRoutes);
// Mounted before adminRoutes so /admin/access/* is never shadowed.
router.use("/admin/access", accessRoutes);
router.use("/org", orgRoutes);
router.use("/teams", teamRoutes);
router.use("/approvals", approvalsRoutes);
router.use("/admin", adminRoutes);
router.use("/grafana", grafanaRoutes);
router.use("/settings", settingsRoutes);
router.use("/projects", credentialRoutes);
router.use("/projects", scopeRoutes);
router.use("/projects", costingRoutes);
router.use("/ssl", sslRoutes);
router.use("/npm", npmRoutes);
router.use("/domains", domainRoutes);
router.use("/services", serviceRoutes);
router.use("/documents", documentRoutes);
router.use("/upload", uploadRoutes);
router.use("/notifications", notificationRoutes);
router.use("/budget", budgetRoutes);
router.use("/requisitions", requisitionRoutes);
router.use("/vendors", vendorRoutes);
router.use("/rfq", rfqRoutes);
router.use("/purchase-orders", purchaseOrderRoutes);
router.use("/direct-purchases", directPurchaseRoutes);
router.use("/goods-receipts", goodsReceiptRoutes);
router.use("/assets", assetRoutes);
router.use("/payments", paymentRoutes);
router.use("/procurement-summary", procurementSummaryRoutes);
router.use("/internal-projects", internalProjectRoutes);
router.use("/helpdesk", helpdeskRoutes);
// Public portal — mounted beside (not inside) the authenticated helpdesk
// router so its routes carry no `authenticate` middleware by construction.
router.use("/helpdesk/portal", helpdeskPortalRoutes);
// Public careers site — anonymous OTP/upload routes with a separate session
// store from the helpdesk portal.
router.use("/careers", careersPublicRoutes);
// Staff hiring requests, openings and applicant review (authenticated).
router.use("/hr/hiring", hiringRoutes);
// Vendor quotation portal — same pattern: no `authenticate`; the invitation
// token is the only credential.
router.use("/vendor-portal", vendorPortalRoutes);
// Company branding — GET routes are public (portal header), upload is
// admin-gated. See branding.routes.ts.
router.use("/branding", brandingRoutes);
router.use("/tasks", taskRoutes);
router.use("/timesheet", timesheetRoutes);
router.use("/microsoft", microsoftRoutes);
router.use("/references", referenceRoutes);

// AI Assistant — chat for every user under /ai, Knowledgebase admin under
// /ai/kb (mounted first so `/kb` never falls into a chat route).
router.use("/ai/kb", aiKbRoutes);
router.use("/ai", aiRoutes);
router.use("/development", developmentRoutes);

export default router;
