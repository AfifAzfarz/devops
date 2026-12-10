import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import {
  SlidersHorizontal,
  ClipboardCheck,
  ChevronRight,
  ShieldCheck,
  Hash,
  Database,
  Globe,
  Building2,
  Timer,
  Bot,
  BriefcaseBusiness,
} from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { TimesheetRulesTab } from '@/features/admin/TimesheetSettingsPage';
import {
  ApprovalPoliciesTab,
  NumberingTab,
  ReferenceDataTab,
} from '@/features/admin/ProcurementSettingsPage';
import { HelpdeskPortalSettingsPage } from '@/features/admin/helpdeskPortal/HelpdeskPortalSettingsPage';
import { CareersPortalSettingsTab } from '@/features/admin/careers/CareersPortalSettingsTab';
import { SlaSettingsTab } from '@/features/admin/helpdeskPortal/SlaSettingsTab';
import { AiSettingsTab } from '@/features/admin/ai/AiSettingsTab';
import { CompanySettingsTab } from '@/features/admin/settings/CompanySettingsTab';

/**
 * System settings.
 *
 * Timesheet and procurement settings used to be two separate pages that each
 * re-implemented a header and a tab bar around the same kind of content. They
 * are one page now: the tabs are grouped by the module they configure, and the
 * active tab is in the URL so a link can point at a specific panel.
 *
 * Nothing in this file fetches or mutates — each tab owns its own data, which
 * is what lets a user holding only `timesheet.settings.manage` land here
 * without the procurement tabs firing requests they will be refused.
 */

const TAB_KEYS = [
  'company',
  'approval-policies',
  'numbering',
  'reference-data',
  'helpdesk-sla',
  'ai',
  'helpdesk-portal',
  'careers-portal',
] as const;

/** Old tab ids kept so bookmarked `?tab=` links still land somewhere sensible. */
const LEGACY_TAB_ALIASES: Record<string, TabKey> = {
  'timesheet-rules': 'approval-policies',
};

type TabKey = (typeof TAB_KEYS)[number];

/**
 * Which permission each tab needs. A tab is only rendered if you hold it, and
 * an array means "any of these".
 *
 * Reference Data is the odd one: it holds the key/value lists plus the
 * Positions, Units and Helpdesk category lists, which are owned by four
 * different modules. Whichever grant you hold decides which groups the picker
 * offers — `ReferenceDataTab` filters them — so the tab itself only needs any
 * one of them. `procurement.settings.manage` is deliberately absent: it admits
 * the page but cannot write a reference-data row, so a procurement-only admin
 * would land on an empty picker. Those two tabs above are what they get.
 *
 * Timesheet categories used to be a tab of their own editing the same
 * `timesheet_category` rows this picker now edits — two screens, one list, and
 * a deactivate done in either place was invisible to the other. They are one
 * entry in the group picker now, which is why `timesheet.settings.manage`
 * admits this tab: it is the grant that writes that group.
 */
const TAB_PERMISSION: Record<TabKey, string | string[] | null> = {
  // Company branding is written through the same settings API as everything
  // else, so the grant that guards those writes guards this tab too
  // (superadmins qualify via their wildcard).
  company: 'admin.settings.manage',
  // One tab holds both approval systems: the amount-tiered document policies
  // and the timesheet routing rules. Either grant opens it; the sections below
  // only render the half the viewer can actually write.
  'approval-policies': ['procurement.settings.manage', 'timesheet.settings.manage'],
  // Numbering is procurement's tabs plus the two helpdesk series. A holder of
  // either grant sees the tab, and `NumberingTab` filters the rows to the ones
  // they can actually save — an admin who owns only helpdesk settings gets the
  // ticket rows, not a table of procurement documents that answer 403.
  numbering: ['procurement.settings.manage', 'helpdesk.settings.manage'],
  'reference-data': [
    'admin.settings.manage',
    'hr.org.manage',
    'helpdesk.ticket.manage',
    'timesheet.settings.manage',
  ],
  // The SLA matrix is written through `helpdesk.settings.manage`; superadmins
  // qualify via their wildcard.
  'helpdesk-sla': 'helpdesk.settings.manage',
  // AI gateway config is platform-wide, same grant as the other system-wide
  // settings tabs. The endpoint/key are never exposed below this tab.
  ai: 'admin.settings.manage',
  // The portal is a platform-wide surface, not a permission-scoped feature —
  // the same reasoning that keeps the route `superAdminOnly`. `null` here
  // means "superadmin only", resolved separately in the visibility filter.
  'helpdesk-portal': null,
  'careers-portal': null,
};

const DEFAULT_TAB: TabKey = 'approval-policies';

/** A tab's grant is satisfied by any one of its permissions; `null` = superadmin. */
const canSee = (can: (permission: string) => boolean, isSuperAdmin: boolean, key: TabKey): boolean => {
  const required = TAB_PERMISSION[key];
  if (required === null) return isSuperAdmin;
  return Array.isArray(required) ? required.some((p) => can(p)) : can(required);
};

export function AdminSettingsPage() {
  const { can, isSuperAdmin } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get('tab') as TabKey | null;

  const visibleTabs = TAB_KEYS.filter((key) => canSee(can, isSuperAdmin, key));

  const resolve = (key: TabKey | null): TabKey => {
    const alias = key ? LEGACY_TAB_ALIASES[key] ?? key : null;
    if (alias && TAB_KEYS.includes(alias) && visibleTabs.includes(alias)) return alias;
    return visibleTabs[0] ?? DEFAULT_TAB;
  };

  const [tab, setTab] = useState<TabKey>(() => resolve(requested));

  // Keep the URL truthful when the tab changes, and re-resolve if the user
  // arrives with `?tab=` pointing somewhere they cannot see.
  useEffect(() => {
    const next = resolve(requested);
    if (next !== tab) setTab(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requested]);

  const changeTab = (next: string) => {
    setTab(next as TabKey);
    const params = new URLSearchParams(searchParams);
    params.set('tab', next);
    setSearchParams(params, { replace: true });
  };

  if (visibleTabs.length === 0) {
    return (
      <div className="space-y-4">
        <PageHeader
          title="Settings"
          description="Manage system-wide configuration"
          icon={SlidersHorizontal}
        />
        <p className="text-sm text-muted-foreground">
          You don&apos;t hold a settings permission. Ask an administrator to grant
          you one in Access Control.
        </p>
      </div>
    );
  }

  // Two groups: timesheet and everything else. Positions, units, helpdesk
  // categories and timesheet categories are not tabs of their own — they are
  // entries in the Reference Data group picker, next to the key/value lists
  // they belong with.
  const visible = (key: TabKey) => visibleTabs.includes(key);
  const showCompany = visible('company');
  const canManageTimesheetApproval = can('timesheet.settings.manage');
  const canManageDocApproval = can('procurement.settings.manage');
  const showOther =
    visible('approval-policies') ||
    visible('numbering') ||
    visible('reference-data') ||
    visible('helpdesk-sla') ||
    visible('ai');
  const showPortal = visible('helpdesk-portal');

  return (
    <div className="animate-fade-in space-y-4">
      <PageHeader
        title="Settings"
        description="Configure company, timesheet, procurement and helpdesk behaviour"
        icon={SlidersHorizontal}
      />

      <Tabs value={tab} onValueChange={changeTab}>
        <TabsList className="flex h-auto w-full flex-wrap justify-start gap-1 p-1">
          {showCompany && (
            <TabsTrigger value="company" className="gap-2">
              <Building2 className="h-3.5 w-3.5" /> Company
            </TabsTrigger>
          )}
          {showPortal && (
            <TabsTrigger value="helpdesk-portal" className="gap-2">
              <Globe className="h-3.5 w-3.5" /> Helpdesk Portal
            </TabsTrigger>
          )}
          {visible('careers-portal') && (
            <TabsTrigger value="careers-portal" className="gap-2">
              <BriefcaseBusiness className="h-3.5 w-3.5" /> Careers Portal
            </TabsTrigger>
          )}
          {showOther && (
            <>
              {visible('approval-policies') && (
                <TabsTrigger value="approval-policies" className="gap-2">
                  <ShieldCheck className="h-3.5 w-3.5" /> Approval Policy
                </TabsTrigger>
              )}
              {visible('numbering') && (
                <TabsTrigger value="numbering" className="gap-2">
                  <Hash className="h-3.5 w-3.5" /> Numbering
                </TabsTrigger>
              )}
              {visible('helpdesk-sla') && (
                <TabsTrigger value="helpdesk-sla" className="gap-2">
                  <Timer className="h-3.5 w-3.5" /> Helpdesk SLA
                </TabsTrigger>
              )}
              {visible('ai') && (
                <TabsTrigger value="ai" className="gap-2">
                  <Bot className="h-3.5 w-3.5" /> AI
                </TabsTrigger>
              )}
              {visible('reference-data') && (
                <TabsTrigger value="reference-data" className="gap-2">
                  <Database className="h-3.5 w-3.5" /> Reference Data
                </TabsTrigger>
              )}
            </>
          )}
        </TabsList>

        {showCompany && (
          <TabsContent value="company" className="mt-4">
            <CompanySettingsTab />
          </TabsContent>
        )}

        {showOther && (
          <>
            <TabsContent value="approval-policies" className="mt-4">
              <div className="space-y-6">
                {canManageDocApproval && <ApprovalPoliciesTab />}
                {canManageTimesheetApproval && (
                  <div>
                    <h2 className="mb-3 text-lg font-semibold">Timesheet approval rules</h2>
                    <div className="mb-3 flex gap-3 rounded-lg border border-border/50 bg-muted/25 p-4">
                      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10">
                        <ClipboardCheck className="h-4 w-4 text-primary" />
                      </div>
                      <div className="space-y-1.5 text-sm">
                        <p className="font-medium">How a timesheet entry finds its approver</p>
                        <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-muted-foreground">
                          {['Category + project + users', 'Category only', 'Any matching rule'].map((step, index) => (
                            <li key={step} className="flex items-center gap-1.5">
                              {index > 0 && <ChevronRight className="h-3 w-3 text-muted-foreground/60" />}
                              <span
                                className={`rounded px-1.5 py-0.5 text-xs ${
                                  index === 0 ? 'bg-primary/10 font-medium text-primary' : 'bg-background/60'
                                }`}
                              >
                                {step}
                              </span>
                            </li>
                          ))}
                        </ol>
                        <p className="text-xs text-muted-foreground">
                          The first active rule by sort order wins. The rule's approver type
                          (project role, users, direct manager or app role) resolves who signs.
                          With no rule, the fallback is project owner → direct manager → super-admin.
                        </p>
                      </div>
                    </div>
                    <TimesheetRulesTab />
                  </div>
                )}
                {!canManageDocApproval && !canManageTimesheetApproval && (
                  <p className="text-sm text-muted-foreground">
                    You do not hold a permission to edit approval settings.
                  </p>
                )}
              </div>
            </TabsContent>
            <TabsContent value="numbering" className="mt-4">
              <NumberingTab />
            </TabsContent>
            <TabsContent value="reference-data" className="mt-4">
              <ReferenceDataTab />
            </TabsContent>
            {visible('helpdesk-sla') && (
              <TabsContent value="helpdesk-sla" className="mt-4">
                <SlaSettingsTab />
              </TabsContent>
            )}
            {visible('ai') && (
              <TabsContent value="ai" className="mt-4">
                <AiSettingsTab />
              </TabsContent>
            )}
          </>
        )}

        {showPortal && (
          <TabsContent value="helpdesk-portal" className="mt-4">
            <HelpdeskPortalSettingsPage />
          </TabsContent>
        )}

        {visible('careers-portal') && (
          <TabsContent value="careers-portal" className="mt-4">
            <CareersPortalSettingsTab />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
