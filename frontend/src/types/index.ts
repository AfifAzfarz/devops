export type PermissionScope = 'self' | 'team' | 'department' | 'all';

export interface AccessPermission {
  name: string;
  scope: PermissionScope;
}

export interface AccessRole {
  id: number;
  name: string;
  level: number;
  color: string | null;
  permissions: string[];
}

/**
 * Resolved effective access from `GET /auth/me`. This is the authoritative
 * source for every client-side gate — role names are kept only for display.
 */
export interface Access {
  isSuperAdmin: boolean;
  level: number;
  roles: AccessRole[];
  teamIds: number[];
  departmentIds: number[];
  directManagerId: number | null;
  permissions: AccessPermission[];
}

export interface User {
  id: number;
  name: string;
  email: string;
  emailVerifiedAt?: string | null;
  isActive?: boolean;
  /** HR record linkage — department drives requisition charge-to and approvals. */
  departmentId?: number | null;
  department?: { id: number; name: string; code: string } | null;
  createdAt?: string;
  updatedAt?: string;
  roles: Role[] | string[];
  permissions: Permission[] | string[];
  access?: Access;
}

export interface Role {
  id?: number;
  name: string;
  guardName?: string;
  description?: string | null;
}

export interface Permission {
  id?: number;
  name: string;
  guardName?: string;
  description?: string | null;
  group?: string | null;
}

export interface Project {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  status: ProjectStatus;
  priority: ProjectPriority;
  repositoryUrl: string | null;
  documentationUrl: string | null;
  ownerId: number | null;
  owner?: User;
  createdAt: string;
  updatedAt: string;

  // Delivery tracking
  projectTypeId?: number | null;
  projectType?: { id: number; name: string } | null;
  startDate?: string | null;
  expectedEndDate?: string | null;
  actualEndDate?: string | null;
  healthStatus?: string;
  delayReason?: string | null;
  recommendation?: string | null;
  // Commercial value: without-tax + tax → with-tax (server-derived)
  valueWithoutTax?: string | number | null;
  taxAmount?: string | number | null;
  valueWithTax?: string | number | null;
  hasWarranty?: boolean;
  warrantyMonths?: number | null;
  isActive?: boolean;
  /** Lets any employee join the project team without PMO action. */
  allowSelfEnroll?: boolean;

  environments?: Environment[];
  infrastructureNodes?: InfrastructureNode[];
  services?: Service[];
  applications?: Application[];
  deployments?: Deployment[];
  incidents?: Incident[];
  documents?: Document[];
  activities?: Activity[];
  teamAssignments?: TeamAssignment[];
  credentials?: Credential[];
  tasks?: unknown[];
  budgetItems?: ProjectBudgetItem[];
  purchaseOrders?: ProjectPurchaseOrder[];
  _count?: {
    environments?: number;
    services?: number;
    infrastructureNodes?: number;
    applications?: number;
    deployments?: number;
    incidents?: number;
  };
}

/** Budget line rolled up onto the project detail page. */
export interface ProjectBudgetItem {
  id: number;
  name?: string | null;
  allocatedBudget: number | string;
  spentBudget?: number | string | null;
  [key: string]: unknown;
}

/** Minimal PO shape needed for the project finance roll-up. */
export interface ProjectPurchaseOrder {
  id: number;
  poNumber?: string | null;
  totalAmount?: number | string | null;
  status?: string;
  [key: string]: unknown;
}

export type ProjectStatus = 'planning' | 'active' | 'inactive' | 'archived';
export type ProjectPriority = 'low' | 'medium' | 'high' | 'critical';

export interface TeamAssignment {
  id: number;
  projectId: number;
  userId: number;
  role: string;
  assignedAt: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  user?: User;
  project?: Project;
}

export interface Environment {
  id: number;
  projectId: number;
  name: string;
  slug: string;
  type: string;
  description: string | null;
  url: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  project?: Project;
}

export type EnvironmentType = 'development' | 'staging' | 'production' | 'testing';

export interface InfrastructureNode {
  id: number;
  projectId: number;
  environmentId: number | null;
  name: string;
  type: NodeType;
  hostname: string | null;
  ipAddress: string | null;
  status: NodeStatus;
  operatingSystem: string | null;
  cpuCores: number | null;
  memoryGb: number | null;
  storageGb: number | null;
  provider: string | null;
  providerRegion: string | null;
  /** SSH/console credentials, returned only to users holding project.credential.view. */
  username: string | null;
  password: string | null;
  teamId?: number | null;
  isActive: boolean;
  metadata: Record<string, unknown> | null;
  createdBy?: number | null;
  createdByUser?: { id: number; name: string; email: string } | null;
  createdAt: string;
  updatedAt: string;
  project?: Project;
  environment?: Environment;
}

export type NodeType = 'server' | 'database' | 'load-balancer' | 'cache' | 'queue' | 'storage' | 'network' | 'container' | 'kubernetes';
export type NodeStatus = 'active' | 'healthy' | 'warning' | 'critical' | 'offline' | 'down' | 'maintenance' | 'unknown';

export interface Service {
  id: number;
  projectId: number;
  environmentId: number | null;
  infrastructureNodeId: number | null;
  name: string;
  slug: string;
  type: string;
  status: string;
  version: string | null;
  port: number | null;
  healthCheckUrl: string | null;
  description: string | null;
  isActive: boolean;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  project?: Project;
  environment?: Environment;
}

export type ServiceType = 'api' | 'web' | 'worker' | 'scheduler' | 'gateway' | 'database' | 'cache' | 'queue' | 'other';
export type ServiceStatus = 'operational' | 'degraded' | 'partial_outage' | 'major_outage' | 'maintenance';

export interface Application {
  id: number;
  projectId: number;
  environmentId: number | null;
  name: string;
  slug: string;
  type: string;
  status: string;
  version: string | null;
  repositoryUrl: string | null;
  deploymentUrl: string | null;
  healthCheckUrl: string | null;
  description: string | null;
  isActive: boolean;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  project?: Project;
  environment?: Environment;
}

export type ApplicationType = 'frontend' | 'backend' | 'fullstack' | 'mobile' | 'cli' | 'library';
export type ApplicationStatus = 'active' | 'inactive' | 'building' | 'deploying' | 'error';

export interface Domain {
  id: number;
  projectId: number | null;
  serviceId: number | null;
  applicationId: number | null;
  name: string;
  type: string;
  status: string;
  registrar: string | null;
  expirationDate: string | null;
  autoRenew: boolean;
  nameservers: Record<string, unknown> | null;
  isActive: boolean;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  project?: Project;
  service?: Service;
  application?: Application;
}

export type DomainSSLStatus = 'valid' | 'expiring_soon' | 'expired' | 'invalid' | 'unknown';

export interface Deployment {
  id: number;
  projectId: number;
  environmentId: number | null;
  applicationId: number | null;
  name: string;
  version: string | null;
  status: string;
  branch: string | null;
  commitHash: string | null;
  commitMessage: string | null;
  deployedBy: number | null;
  deployedAt: string | null;
  completedAt: string | null;
  durationSeconds: number | null;
  isRollback: boolean;
  rollbackFromId: number | null;
  notes: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  project?: Project;
  environment?: Environment;
  application?: Application;
  deployedByUser?: User;
}

export type DeploymentStatus = 'pending' | 'in_progress' | 'completed' | 'failed' | 'rolled_back';

export interface Incident {
  id: number;
  projectId: number;
  environmentId: number | null;
  title: string;
  slug: string;
  description: string | null;
  severity: string;
  status: string;
  priority: string;
  assignedTo: number | null;
  reportedBy: number | null;
  startedAt: string | null;
  resolvedAt: string | null;
  rootCause: string | null;
  resolution: string | null;
  isActive: boolean;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  project?: Project;
  environment?: Environment;
  reportedUser?: User;
  assignedUser?: User;
}

export type IncidentSeverity = 'low' | 'medium' | 'high' | 'critical';
export type IncidentStatus = 'open' | 'investigating' | 'identified' | 'monitoring' | 'resolved' | 'closed';

export interface ChangeManagement {
  id: number;
  projectId: number;
  environmentId: number | null;
  title: string;
  slug: string;
  description: string | null;
  type: string;
  status: string;
  riskLevel: string;
  priority: string;
  requestedBy: number | null;
  approvedBy: number | null;
  implementedBy: number | null;
  requestedAt: string | null;
  approvedAt: string | null;
  implementedAt: string | null;
  rollbackPlan: string | null;
  notes: string | null;
  isActive: boolean;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  project?: Project;
}

export type ChangeType = 'standard' | 'normal' | 'emergency';
export type ChangeStatus = 'draft' | 'pending_approval' | 'approved' | 'scheduled' | 'in_progress' | 'completed' | 'rejected' | 'cancelled';
export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';

export interface BackupJob {
  id: number;
  projectId: number;
  environmentId: number | null;
  name: string;
  slug: string;
  type: string;
  status: string;
  schedule: string | null;
  retentionDays: number;
  storageLocation: string | null;
  storagePath: string | null;
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastBackupSizeBytes: number | null;
  isActive: boolean;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  project?: Project;
  environment?: Environment;
}

export type BackupType = 'full' | 'incremental' | 'differential' | 'snapshot';
export type BackupStatus = 'success' | 'failed' | 'in_progress' | 'cancelled';

export interface DisasterRecoveryPlan {
  id: number;
  projectId: number;
  name: string;
  slug: string;
  description: string | null;
  type: string;
  status: string;
  priority: string;
  rpoHours: number | null;
  rtoHours: number | null;
  lastTestedAt: string | null;
  nextTestAt: string | null;
  testResults: Record<string, unknown> | null;
  procedures: Record<string, unknown> | null;
  contacts: Record<string, unknown> | null;
  isActive: boolean;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  project?: Project;
}

export interface SecurityFinding {
  id: number;
  projectId: number;
  applicationId: number | null;
  title: string;
  slug: string;
  description: string | null;
  status: string;
  severity: string;
  priority: string;
  type: string;
  source: string | null;
  cveId: string | null;
  cvssScore: number | null;
  affectedComponent: string | null;
  remediation: string | null;
  assignedTo: number | null;
  reportedBy: number | null;
  foundAt: string | null;
  resolvedAt: string | null;
  isActive: boolean;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  project?: Project;
  application?: Application;
}

export interface Document {
  id: number;
  projectId: number;
  title: string;
  slug: string;
  content: string | null;
  type: string;
  status: string;
  authorId: number | null;
  version: string;
  isActive: boolean;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  project?: Project;
  author?: User;
}

export interface Activity {
  id: number;
  logName: string | null;
  description: string;
  subjectType: string | null;
  subjectId: number | null;
  event: string | null;
  causerId: number | null;
  causerType: string | null;
  properties: Record<string, unknown> | null;
  batchUuid: string | null;
  createdAt: string;
  updatedAt: string;
  user?: User;
}

export interface DashboardStats {
  totalProjects: number;
  activeProjects: number;
  totalInfrastructureNodes: number;
  healthyNodes: number;
  warningNodes: number;
  criticalNodes: number;
  openIncidents: number;
  criticalIncidents: number;
  recentDeployments: Deployment[];
  recentActivities: { id: number; action: string; createdAt: string }[];
  expiringSSLCertificates: { id: number; name: string; notAfter: string | null }[];
  resourceHealth: {
    healthy: number;
    warning: number;
    critical: number;
  };
}

export interface ApiResponse<T> {
  success: boolean;
  data: T;
  message?: string;
  errors?: Record<string, string[]>;
}

export interface PaginatedResponse<T> {
  success: boolean;
  data: T[];
  meta: {
    currentPage: number;
    lastPage: number;
    perPage: number;
    total: number;
    unreadCount?: number;
  };
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface RegisterRequest {
  name: string;
  email: string;
  password: string;
  password_confirmation: string;
}

export interface AuthResponse {
  user: {
    id: number;
    name: string;
    email: string;
    roles: string[];
    permissions: string[];
  };
  accessToken: string;
}

export interface ProjectFilters {
  search?: string;
  status?: ProjectStatus;
  priority?: ProjectPriority;
  /** Only projects this user owns or is on the team for. */
  mine?: boolean;
  page?: number;
  perPage?: number;
}

export interface Credential {
  id: number;
  projectId: number;
  name: string;
  type: CredentialType;
  host: string;
  port: number | null;
  username: string | null;
  password: string;
  hasPassword?: boolean;
  description: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export type CredentialType = 'server' | 'database' | 'ssh' | 'api' | 'other';

// ── Notification Types ──────────────────────────────────────────────────────
export interface Notification {
  id: number;
  userId: number;
  type: string;
  title: string;
  message: string;
  link: string | null;
  isRead: boolean;
  createdAt: string;
}

export type NotificationType = 'welcome' | 'incident' | 'deployment' | 'system' | 'security';

export interface NotificationPreferences {
  /** Email copies of notifications. */
  email: boolean;
  /** In-app notification records (the bell). */
  inApp: boolean;
  /** Audible chime on arrival. */
  sound: boolean;
  /** Per-type overrides, keyed by Notification.type. */
  types?: Record<string, { email?: boolean; inApp?: boolean; sound?: boolean }>;
}

export interface BudgetLineItem {
  id: number;
  budgetItemId: number;
  description: string;
  category: string;
  qty: number;
  unitPrice: number;
  uom: string | null;
  remark: string | null;
  sortOrder: number;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: string | null;
  /** Synthetic line shown for budgets created before line items existed. */
  legacy?: boolean;
}

export interface BudgetLineInput {
  id?: number;
  description: string;
  category: string;
  qty: number;
  unitPrice: number;
  uom?: string | null;
  remark?: string | null;
  sortOrder?: number;
}

export type BudgetScope = 'division' | 'programme';

export interface BudgetRequisitionItem {
  id: number;
  description: string;
  category: string | null;
  qty: number;
  unitPrice: number;
}

export interface BudgetRequisition {
  id: number;
  referenceNumber: string | null;
  purpose: string | null;
  totalEstimatedCost: number;
  status: string;
  approvedByDate: string | null;
  createdAt: string;
  budgetLineItemId: number | null;
  budgetLineItem?: { id: number; category: string; description: string } | null;
  items: BudgetRequisitionItem[];
  createdByUser?: { id: number; name: string } | null;
}

export interface BudgetItem {
  id: number;
  projectId: number | null;
  internalProjectId: number | null;
  internalProject?: { id: number; name: string; slug?: string } | null;
  project?: { id: number; name: string } | null;
  budgetType: string;
  division: string;
  category: string;
  description: string;
  details: string | null;
  requestor: string;
  requestedById?: number | null;
  requestedBy?: { id: number; name: string; email?: string } | null;
  submittedBy?: { id: number; name: string } | null;
  approvedBy?: { id: number; name: string } | null;
  submittedAt?: string | null;
  approvedAt?: string | null;
  reviewComment?: string | null;
  revision?: number;
  allocatedBudget: number;
  utilizedBudget: number;
  poNumber: string | null;
  currency: string;
  status: string;
  fiscalYear: string | null;
  isActive: boolean;
  metadata: any | null;
  lines?: BudgetLineItem[];
  revisions?: BudgetRevision[];
  expenditures?: BudgetExpenditure[];
  requisitions?: BudgetRequisition[];
  createdAt: string;
  updatedAt: string;
}

export interface BudgetExpenditure {
  id: number;
  budgetItemId: number;
  amount: number;
  description: string;
  category?: string | null;
  vendor: string | null;
  invoiceNumber: string | null;
  poNumber: string | null;
  expenditureDate: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BudgetRevisionChangeField {
  field: string;
  label?: string;
  from: unknown;
  to: unknown;
}

export interface BudgetRevisionChanges {
  fields: BudgetRevisionChangeField[];
  lines: {
    added: BudgetRevisionLine[];
    removed: BudgetRevisionLine[];
    updated: {
      id: number;
      description: string;
      fields: BudgetRevisionChangeField[];
    }[];
  };
  total: { from: number; to: number; delta: number } | null;
}

export interface BudgetRevisionLine {
  id: number;
  description: string;
  category: string;
  qty: number;
  unitPrice: number;
  uom: string | null;
  remark: string | null;
  sortOrder: number;
}

export interface BudgetRevision {
  id: number;
  budgetItemId: number;
  version: number;
  event: string;
  actorId: number | null;
  comment: string | null;
  snapshot: unknown;
  changes: BudgetRevisionChanges | null;
  createdAt: string;
  actor?: { id: number; name: string } | null;
}

/** Category codes are master data; keep the type open rather than a union. */
export type BudgetCategory = string;

export type BudgetStatus =
  | 'draft'
  | 'submitted'
  | 'amendment_requested'
  | 'approved'
  | 'rejected'
  | 'active'
  | 'closed'
  | 'request';

export interface BudgetSummary {
  totalAllocated: number;
  totalUtilized: number;
  totalBalance: number;
  utilizationPercent: number;
  budgetCount: number;
  categories: BudgetCategorySummary[];
  divisions: BudgetDivisionSummary[];
  statuses: BudgetStatusSummary[];
  scopes: BudgetScopeSummary[];
  pending: BudgetPendingSummary;
}

export interface BudgetStatusSummary {
  status: string;
  count: number;
  allocated: number;
  utilized: number;
}

export interface BudgetScopeSummary {
  scope: 'division' | 'programme';
  count: number;
  allocated: number;
  utilized: number;
}

export interface BudgetPendingAging {
  bucket: string;
  count: number;
  allocated: number;
}

export interface BudgetPendingSummary {
  count: number;
  allocated: number;
  oldestDays: number;
  aging: BudgetPendingAging[];
}

export interface BudgetCategorySummary {
  name: string;
  allocated: number;
  utilized: number;
  balance: number;
  utilizationPercent: number;
}

export interface BudgetDivisionSummary {
  name: string;
  allocated: number;
  utilized: number;
  balance: number;
}

export interface FiscalYearBudget {
  id: number;
  description: string;
  status: string;
  division: string;
  internalProjectId: number | null;
  internalProject: { id: number; name: string } | null;
  allocated: number;
  utilized: number;
  balance: number;
  utilizationPercent: number;
  approvedAt: string | null;
  submittedAt: string | null;
}

export interface FiscalYearSummary {
  fiscalYear: string;
  budgetCount: number;
  totalAllocated: number;
  totalUtilized: number;
  totalBalance: number;
  utilizationPercent: number;
  budgets: FiscalYearBudget[];
}

export interface BudgetOption {
  id: number;
  description: string;
  category: string;
  division: string;
  budgetType: string;
  allocatedBudget: number;
  utilizedBudget: number;
  currency: string;
  fiscalYear: string | null;
  internalProject: { id: number; name: string } | null;
}

export interface BudgetForm {
  scope: BudgetScope;
  division?: string | null;
  internalProjectId?: number | null;
  fiscalYear: string;
  currency: string;
  description: string;
  details?: string | null;
  lines: BudgetLineInput[];
}

export type ExpenditureForm = Omit<
  BudgetExpenditure,
  'id' | 'budgetItemId' | 'isActive' | 'createdAt' | 'updatedAt'
>;

// ── Requisition Form Types ──────────────────────────────────────────────────

export interface RequisitionItem {
  id?: number;
  requisitionFormId?: number;
  description: string;
  qty: number;
  unitPrice: number;
  uom: string | null;
  remark: string | null;
  isActive?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface RequisitionApprovalStep {
  id: number;
  requisitionId: number;
  approverId: number;
  status: string;
  order: number;
  comments: string | null;
  respondedAt: string | null;
  approver?: {
    id: number;
    name: string;
    email: string;
    /** The approver's job title — printed on the requisition signature block. */
    position?: { name: string } | null;
  };
}

export interface RequisitionForm {
  id: number;
  /** Printed reference from the `req` numbering config (REQ-2026-0001). */
  referenceNumber?: string | null;
  division: string;
  processOwner: string | null;
  budgetItemId: number | null;
  /** The budget line (sub-budget item) this departmental requisition taps. */
  budgetLineItemId?: number | null;
  budgetLineItem?: { id: number; category: string; description: string } | null;
  /** rfq = draft an RFQ after approval; direct_purchase = quote-backed DP. */
  sourcingMethod?: 'rfq' | 'direct_purchase';
  sourcingVendorId?: number | null;
  sourcingVendor?: { id: number; name: string; email?: string | null } | null;
  projectId: number | null;
  /** The scope item (sub-budget) this requisition draws from — project mode. */
  scopeItemId?: number | null;
  /** Programme linkage when raised against an internal project. */
  internalProjectId?: number | null;
  internalProject?: { id: number; name: string } | null;
  totalEstimatedCost: number;
  requiredDate: string | null;
  purpose: string | null;
  status: 'draft' | 'submitted' | 'approved' | 'rejected';
  requestedByName: string | null;
  requestedByDate: string | null;
  approvedByName: string | null;
  approvedByDate: string | null;
  isActive: boolean;
  metadata: any | null;
  createdAt: string;
  updatedAt: string;
  items?: RequisitionItem[];
  approvals?: RequisitionApprovalStep[];
  budgetItem?: {
    id: number;
    description: string;
    division: string;
    allocatedBudget: number;
    utilizedBudget: number;
    currency: string;
  } | null;
}

export type RequisitionFormStatus = 'draft' | 'submitted' | 'approved' | 'rejected';

export type RequisitionFormForm = Omit<RequisitionForm, 'id' | 'isActive' | 'createdAt' | 'updatedAt'> & {
  items: RequisitionItem[];
};

// ==================== Helpdesk Types ====================

export interface HelpdeskCategory {
  id: number;
  name: string;
  description: string | null;
  icon: string | null;
  color: string | null;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  _count?: { tickets: number };
}

export interface HelpdeskTicket {
  id: number;
  /** Stable URL token — detail links prefer this over the enumerable id. */
  publicId: string | null;
  /** Human-facing number (HD-0001) from the numbering config. */
  ticketNumber: string | null;
  projectId: number | null;
  title: string;
  slug: string;
  description: string | null;
  status: HelpdeskTicketStatus;
  priority: HelpdeskTicketPriority;
  categoryId: number | null;
  source: string;
  assignedTo: number | null;
  reportedBy: number | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  slaResponseAt: string | null;
  slaResolutionAt: string | null;
  resolvedAt: string | null;
  closedAt: string | null;
  satisfaction: number | null;
  resolutionNotes: string | null;
  isActive: boolean;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  category?: { id: number; name: string; color: string | null } | null;
  assignee?: { id: number; name: string; email: string } | null;
  reporter?: { id: number; name: string; email: string } | null;
  project?: { id: number; name: string; slug: string } | null;
  comments?: HelpdeskComment[];
  attachments?: HelpdeskAttachment[];
  _count?: { comments: number; attachments: number };
}

export type HelpdeskTicketStatus = 'open' | 'in_progress' | 'awaiting_response' | 'resolved' | 'closed' | 'reopened';

export type HelpdeskTicketPriority = 'low' | 'medium' | 'high' | 'urgent';

export interface HelpdeskComment {
  id: number;
  ticketId: number;
  userId: number | null;
  /** Display name for external (portal) comments — `userId` is null there. */
  authorName?: string | null;
  content: string;
  isInternal: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  user?: { id: number; name: string; email: string } | null;
  /** Files posted with the comment, rendered inside its bubble. */
  attachments?: HelpdeskAttachment[];
}

export interface HelpdeskAttachment {
  id: number;
  ticketId: number;
  commentId: number | null;
  filename: string;
  originalName: string;
  mimeType: string;
  size: number;
  path: string;
  uploadedBy: number | null;
  isActive: boolean;
  createdAt: string;
  uploader?: { id: number; name: string } | null;
}

export interface HelpdeskStats {
  total: number;
  open: number;
  inProgress: number;
  awaitingResponse: number;
  resolvedToday: number;
  closedToday: number;
  myOpenTickets: number;
  priority: {
    urgent: number;
    high: number;
    medium: number;
    low: number;
  };
  avgSatisfaction: number;
  totalRated: number;
}

export type HelpdeskTicketForm = Omit<HelpdeskTicket, 'id' | 'isActive' | 'createdAt' | 'updatedAt' | 'slug'>;

// ==================== My Work Portal (Timesheet / Calendar) ====================

export type TimeEntryStatus = 'draft' | 'submitted' | 'approved' | 'rejected';

export interface TimeEntry {
  id: number;
  userId: number;
  workDate: string; // YYYY-MM-DD
  hours: number;
  description: string;
  taskId: number | null;
  subtaskId: number | null;
  projectId: number | null;
  categoryValue: string;
  status: TimeEntryStatus;
  startTime?: string | null; // actual work period start (e.g. meeting from Teams)
  endTime?: string | null; // actual work period end
  submittedAt: string | null;
  decidedAt: string | null;
  approverId: number | null;
  approvalRuleId: number | null;
  approvalStep?: number | null;
  approvalChain?: TimesheetChainStep[] | null;
  rejectReason: string | null;
  createdAt: string;
  updatedAt: string;
  user?: { id: number; name: string; email: string };
  approver?: { id: number; name: string; email: string } | null;
  task?: { id: number; title: string; projectId?: number } | null;
  subtask?: { id: number; title: string; status?: string } | null;
  project?: { id: number; name: string } | null;
  sourceLabel?: string;
  kind?: 'entry';
}

export interface TaskSubtask {
  id: number;
  taskId: number;
  title: string;
  description: string | null;
  assigneeId: number | null;
  dueDate: string | null;
  status: 'open' | 'in_progress' | 'done';
  position: number;
  assignee?: { id: number; name: string; email: string } | null;
}

export type TimesheetApproverType = 'project_role' | 'users' | 'direct_manager' | 'app_role';

export interface TimesheetApprovalRule {
  id: number;
  name: string;
  isActive: boolean;
  sortOrder: number;
  /** Comma-joined timesheet_category values (null = any category). */
  categoryValue: string | null;
  projectId: number | null;
  approverType: TimesheetApproverType;
  projectRoleId: number | null;
  appRole: string | null;
  /** Submitters this rule applies to (empty = everyone). */
  appliesTo?: { userId: number; user?: { id: number; name: string; email: string } }[];
  /** Ordered approver chain for the `users` type — index 0 = step 1. */
  approvers?: { step: number; userId: number; user?: { id: number; name: string; email: string } }[];
  projectRole?: { id: number; name: string } | null;
}

/** One entry in an entry's approval-chain snapshot. */
export interface TimesheetChainStep {
  step: number;
  userId: number;
  name: string;
  decidedAt?: string;
  decidedBy?: number;
}

export interface CalendarTaskEvent {
  kind: 'task' | 'subtask';
  id: number;
  /** uuid URL token — /tasks/:publicId, when the backend returned it. */
  publicId?: string | null;
  title: string;
  dueDate: string | null;
  projectId: number;
  projectName: string;
  priority: string;
  column: string | null;
  isOverdue: boolean;
  parentTaskId: number | null;
  parentTaskPublicId?: string | null;
}

export interface CalendarMeetingEvent {
  kind: 'meeting';
  id: number;
  msEventId: string;
  title: string;
  startAt: string; // ISO datetime
  endAt: string; // ISO datetime
  isOnlineMeeting: boolean;
  joinUrl: string | null;
  organizer: string | null;
  attended: boolean;
  timeEntryId: number | null;
}

export interface CalendarEventsResponse {
  tasks: CalendarTaskEvent[];
  meetings?: CalendarMeetingEvent[];
  entries: TimeEntry[];
}

/** The WBS work package a task delivers (scope ↔ kanban spine). */
export interface TaskScopeRef {
  id?: number;
  wbsNumber: string;
  title: string;
}

export interface MyTaskOption {
  id: number;
  title: string;
  projectId: number;
  projectName: string;
  scopeItem?: TaskScopeRef | null;
  subtasks: { id: number; title: string; status: string; assigneeId: number | null }[];
}

/** A task the user may log against, with the subtasks they may claim. */
export interface EnrollableTask {
  id: number;
  title: string;
  projectId: number;
  projectName: string;
  scopeItem?: TaskScopeRef | null;
  subtasks: {
    id: number;
    title: string;
    status: string;
    /** False when the subtask is assigned to somebody else. */
    claimable: boolean;
  }[];
}

export interface EnrollableProject {
  id: number;
  name: string;
  slug: string;
  role: string;
}

/** Response of `GET /timesheet/enrollable` — everything the entry form may offer. */
export interface EnrollableOptions {
  projects: EnrollableProject[];
  tasks: EnrollableTask[];
  categories: { value: string; label: string }[];
  events: {
    id: number;
    subject: string;
    startAt: string;
    endAt: string;
    attended: boolean;
  }[];
}

